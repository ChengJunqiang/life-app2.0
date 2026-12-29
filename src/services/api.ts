import type {
  AppSession, CategoryReport, DictionaryOption, ItemDraft, ItemFilters,
  ItemKind, ItemList, LifeItem, MonthlyReport, ServerUser, TotalReport,
  CoffeeDetail, CoffeePeriod, CoffeeStats,
} from '../types';

interface ErrorMetadata { captchaRequired?: unknown; code?: unknown }

export class ApiError extends Error {
  status: number;
  uncertain: boolean;
  captchaRequired: boolean;
  code: string;

  constructor(message: string, status = 0, uncertain = false, metadata: ErrorMetadata = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.uncertain = uncertain;
    this.captchaRequired = metadata.captchaRequired === true;
    this.code = typeof metadata.code === 'string' && [
      'CAPTCHA_REQUIRED', 'CAPTCHA_INVALID', 'BIOMETRIC_REVOKED', 'BIOMETRIC_PROOF_INVALID', 'BIOMETRIC_ENROLLMENT_REQUIRED',
    ].includes(metadata.code) ? metadata.code : '';
  }
}

export type LoginCaptcha = { captchaRequired: false } | {
  captchaRequired: true; captchaId: string; image: string; expiresIn: number;
};

export interface CaptchaAnswer { captchaId: string; captchaCode: string }

interface ApiOptions {
  serverUrl: string;
  token?: string;
  biometric?: boolean;
  allowHttp?: boolean;
  timeoutMs?: number;
  onUnauthorized?: () => void | Promise<void>;
}

type JsonBody = Record<string, unknown>;
const uncertainMessage = '提交结果尚未确认，请先刷新账目明细核对，勿重复提交。';
const screenshotPath = '/items/recognize-screenshot';

export function normalizeServerUrl(value: string, allowHttp = false) {
  if (!value.trim()) throw new ApiError('请先填写服务地址。');
  let url: URL;
  try { url = new URL(value.trim()); }
  catch { throw new ApiError('服务地址格式不正确，请填写完整的 HTTPS 地址。'); }
  if (url.protocol !== 'https:' && !(allowHttp && url.protocol === 'http:')) {
    throw new ApiError('请使用 HTTPS 服务地址；HTTP 仅限本地开发。');
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new ApiError('服务地址不能包含账号、密码、查询参数或锚点。');
  }
  return url.href.replace(/\/+$/, '').replace(/\/life$/, '');
}

function amount(value: unknown) {
  const number = Number(value ?? 0);
  if (!Number.isFinite(number)) throw new ApiError('服务端返回了无效金额，请稍后重试。');
  return number;
}

function object(value: unknown): JsonBody {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ApiError('服务响应格式不正确，请检查 API 地址。');
  }
  return value as JsonBody;
}

function array(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new ApiError('服务响应缺少列表数据，请检查 API 版本。');
  return value;
}

function mapUser(value: unknown): ServerUser {
  const row = object(value);
  if (!Number.isInteger(Number(row.id)) || Number(row.id) <= 0 || !row.account) {
    throw new ApiError('登录用户信息不完整，请重新登录。');
  }
  return {
    id: Number(row.id), account: String(row.account), name: String(row.name || row.account),
    isAdmin: row.isAdmin == null ? undefined : Number(row.isAdmin),
    roles: Array.isArray(row.roles) ? row.roles.map(String) : undefined,
    ...(Array.isArray(row.menuPermissions) ? { menuPermissions: row.menuPermissions.map(String) } : {}),
  };
}

function mapItem(value: unknown): LifeItem {
  const row = object(value);
  if (!Number.isInteger(Number(row.id)) || Number(row.id) <= 0) throw new ApiError('服务端返回的账目编号无效。');
  return {
    id: Number(row.id), item: String(row.item ?? ''), itemType: String(row.itemType ?? ''),
    money: amount(row.money), type: Number(row.type) as ItemKind,
    itemDate: String(row.itemDate ?? '').slice(0, 10), remark: String(row.remark ?? ''),
    payType: String(row.payType ?? ''), address: String(row.address ?? ''), imageUrl: String(row.imageUrl ?? ''),
    createId: row.createId == null ? undefined : Number(row.createId),
    createUser: String(row.createUser ?? ''), createTime: String(row.createTime ?? ''), updateTime: String(row.updateTime ?? ''),
  };
}

function withQuery(path: string, params: Record<string, unknown>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') query.set(key, String(value));
  }
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}

export function createLifeApi(options: ApiOptions) {
  const serverUrl = normalizeServerUrl(options.serverUrl, options.allowHttp);

  async function request(path: string, init: RequestInit = {}, bearerToken = options.token || ''): Promise<JsonBody> {
    try {
      return await send(path, init, bearerToken);
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401 || !bearerToken || !options.onUnauthorized) throw error;
      if (bearerToken === options.token) {
        const renewal = options.onUnauthorized();
        if (!renewal) throw error;
        await renewal;
      }
      // A delayed 401 may already have been handled by another request. Only
      // retry reads, once, and only within the same account's API instance.
      const next = options.token;
      if (next && next !== bearerToken) {
        if (!init.method || init.method === 'GET') {
          try { return await send(path, init, next); }
          catch (retryError) {
            if (retryError instanceof ApiError && retryError.status === 401) {
              throw new ApiError('暂时无法确认登录状态，请稍后重试。', 401);
            }
            throw retryError;
          }
        }
        throw new ApiError('登录已更新，本次操作未提交，请确认后重试。', 401);
      }
      throw new ApiError('本次操作未完成，请确认后重试。', 401);
    }
  }

  async function send(path: string, init: RequestInit, bearerToken: string): Promise<JsonBody> {
    const recognition = path === screenshotPath;
    const mutation = !recognition && path.startsWith('/items/') && !!init.method && init.method !== 'GET';
    const headers = new Headers(init.headers);
    headers.set('Accept', 'application/json');
    if (init.body) headers.set('Content-Type', 'application/json');
    if (bearerToken) headers.set('Authorization', `Bearer ${bearerToken}`);
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (init.signal?.aborted) abort();
    else init.signal?.addEventListener('abort', abort);
    const timer = setTimeout(abort, options.timeoutMs ?? (recognition ? 45000 : 15000));
    try {
      const response = await fetch(`${serverUrl}/life${path}`, { ...init, headers, signal: controller.signal });
      if (!response.ok) {
        const uncertain = mutation && response.status >= 500;
        let reason = '';
        let metadata: ErrorMetadata = {};
        try {
          const problem = object(await response.json());
          if (typeof problem.message === 'string') reason = problem.message;
          metadata = { captchaRequired: problem.captchaRequired, code: problem.code };
        } catch { /* Gateways may return HTML errors. Use safe status fallbacks. */ }
        const fallback = response.status === 401 ? (bearerToken ? '登录已过期，请重新登录。' : '用户名或密码错误。')
          : response.status === 403 ? '没有此操作的权限。'
            : response.status === 429 ? '请求过于频繁，请稍后重试。'
              : response.status === 503 ? '服务暂不可用，请稍后重试。'
                : `请求失败（${response.status}），请稍后重试。`;
        throw new ApiError(
          response.status === 401 && bearerToken ? fallback : `${reason || fallback}${uncertain ? ` ${uncertainMessage}` : ''}`,
          response.status, uncertain, metadata,
        );
      }
      let body: JsonBody;
      try { body = object(await response.json()); }
      catch {
        throw new ApiError(
          mutation ? `服务响应格式不正确。${uncertainMessage}` : '服务响应格式不正确，请检查地址是否指向 life-api。',
          0, mutation,
        );
      }
      // Existing life-api reports application errors in JSON, often with HTTP 200.
      if (body.status !== undefined && Number(body.status) !== 200) {
        const status = Number(body.status);
        const uncertain = mutation && status >= 500;
        throw new ApiError(
          status === 401 ? (bearerToken ? '登录已过期，请重新登录。' : '用户名或密码错误。')
            : `${String(body.message || '请求失败。')}${uncertain ? ` ${uncertainMessage}` : ''}`,
          status, uncertain, body,
        );
      }
      return body;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      const message = controller.signal.aborted ? '请求超时。' : '无法连接服务，请检查网络和服务地址。';
      throw new ApiError(`${message}${mutation ? uncertainMessage : ''}`, 0, mutation);
    } finally {
      clearTimeout(timer);
      init.signal?.removeEventListener('abort', abort);
    }
  }

  async function write(path: string, method: string, data: unknown) {
    const result = await request(path, { method, body: JSON.stringify(data) });
    if (Number(result.status) !== 200) {
      const uncertain = path.startsWith('/items/');
      throw new ApiError(`未收到服务端的操作确认。${uncertain ? uncertainMessage : '请稍后重试。'}`, 0, uncertain);
    }
  }

  return {
    usesHttps: serverUrl.startsWith('https:'),
    async getLoginCaptcha(username: string): Promise<LoginCaptcha> {
      const result = await request('/auth/captcha', { method: 'POST', body: JSON.stringify({ username }) }, '');
      if (Number(result.status) !== 200) throw new ApiError('无法读取图形验证码，请重试。');
      const data = object(result.data);
      if (data.captchaRequired === false) return { captchaRequired: false };
      if (data.captchaRequired !== true || typeof data.captchaId !== 'string' || !/^[a-f0-9]{64}$/.test(data.captchaId) ||
          typeof data.image !== 'string' || data.image.length > 262144 ||
          !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(data.image) ||
          typeof data.expiresIn !== 'number' || !Number.isInteger(data.expiresIn) || data.expiresIn < 1 || data.expiresIn > 120) {
        throw new ApiError('图形验证码响应不完整，请刷新后重试。');
      }
      return { captchaRequired: true, captchaId: data.captchaId, image: data.image, expiresIn: data.expiresIn };
    },
    async login(username: string, password: string, captcha?: CaptchaAnswer): Promise<AppSession> {
      const result = await request('/auth/login', {
        method: 'POST', body: JSON.stringify({ username, password, ...(options.biometric ? { biometric: true } : {}), ...(captcha ? {
          captchaId: captcha.captchaId, captchaCode: captcha.captchaCode,
        } : {}) }),
      }, '');
      if (result.data !== true || typeof result.message !== 'string' || !result.message) {
        throw new ApiError(result.data === false ? '用户名或密码错误。' : '登录响应格式不正确。', result.data === false ? 401 : 0, false, result);
      }
      const info = await request('/auth/info', { cache: 'no-store' }, result.message);
      const session: AppSession = { serverUrl, token: result.message, user: mapUser(info.data) };
      if (options.biometric && typeof result.biometricEnrollment === 'string' && /^[a-f0-9]{64}$/.test(result.biometricEnrollment)) {
        session.biometricEnrollment = result.biometricEnrollment;
      }
      return session;
    },
    async registerBiometric(token: string, biometricEnrollment: string, publicKey: string) {
      const result = await request('/auth/biometric/register', {
        method: 'POST', body: JSON.stringify({ biometricEnrollment, publicKey }),
      }, token);
      if (result.status !== 200 || result.data !== true) throw new ApiError('未能确认设备绑定，请重试。');
    },
    async removeBiometric(token: string) {
      const result = await request('/auth/biometric/remove', { method: 'POST', body: '{}' }, token);
      if (result.status !== 200 || result.data !== true) throw new ApiError('未能确认设备解绑，请重试。');
    },
    async biometricChallenge() {
      const result = await request('/auth/biometric/challenge', { method: 'POST', body: '{}' }, '');
      const { challenge } = object(result.data);
      if (result.status !== 200 || typeof challenge !== 'string' || !/^[a-f0-9]{64}$/.test(challenge)) {
        throw new ApiError('未能获取生物识别验证请求，请重试。');
      }
      return challenge;
    },
    async loginBiometric(challenge: string, publicKey: string, signature: string): Promise<AppSession> {
      const result = await request('/auth/biometric/login', {
        method: 'POST', body: JSON.stringify({ challenge, publicKey, signature }),
      }, '');
      if (result.status !== 200 || result.data !== true || typeof result.message !== 'string' || !/^[a-f0-9]{64}$/.test(result.message)) {
        throw new ApiError('生物识别登录响应不完整，请重试。');
      }
      const info = await request('/auth/info', { cache: 'no-store' }, result.message);
      return { serverUrl, token: result.message, user: mapUser(info.data) };
    },
    async getCurrentUser() { return mapUser((await request('/auth/info', { cache: 'no-store' })).data); },
    async logout() { await write('/auth/logout', 'POST', {}); },
    async linkEatWhat(raw: string) {
      const code = raw.replace(/[\s-]/g, '').toUpperCase();
      if (!/^[A-HJ-NP-Z2-9]{12}$/.test(code)) throw new ApiError('请输入 EatWhat 生成的 12 位关联码。', 400);
      await write('/journals/link', 'POST', { code });
    },
    async unlinkEatWhat() { await write('/journals/unlink', 'POST', {}); },
    async getCoffeeStats(period: CoffeePeriod, today: string, date?: string): Promise<CoffeeStats> {
      const url = withQuery('/journals/stats', { period, today, date });
      const result = await request(url, { cache: 'no-store' });
      const { account, report } = object(result.data) as unknown as CoffeeStats;
      if (result.status !== 200 || (account !== null && (typeof account?.active !== 'boolean' || !account.username)) ||
          (account?.active ? !report || !Array.isArray(report.dates) || !report.dates.some(day => day.start === report.start)
            || !Number.isSafeInteger(report.total) || (report.average !== null && !Number.isFinite(report.average))
            || ![report.byCount, report.byRating, report.bars, report.tags, report.notes].every(Array.isArray)
            || (report.total > 0 && !report.bars.length) : report !== null)) {
        throw new ApiError('咖啡统计信息不完整，请刷新后重试。');
      }
      return { account, report };
    },
    async getCoffeeDetail(id: number): Promise<CoffeeDetail> {
      if (!Number.isSafeInteger(id) || id <= 0) throw new ApiError('手记编号无效。');
      const result = await request(`/journals/coffee/${id}`, { cache: 'no-store' });
      const detail = object(result.data) as unknown as CoffeeDetail;
      if (result.status !== 200 || detail.id !== id || !detail.name ||
          !['home', 'shop'].includes(detail.kind)) {
        throw new ApiError('手记详情不完整，请刷新后重试。');
      }
      return detail;
    },
    async listItems(filters: ItemFilters): Promise<ItemList> {
      const result = await request(withQuery('/items/query', { ...filters }));
      const rows = array(result.data);
      // Personal reports must not interpret missing totals, amounts or types as zero.
      if (filters.createId !== undefined) {
        const decimal = (value: unknown) => /^\d+(\.\d+)?$/.test(String(value));
        if (Number(result.status) !== 200 || !/^\d+$/.test(String(result.count)) || !decimal(result.sum) ||
            rows.some(value => !decimal(object(value).money) || !/^\d+$/.test(String(object(value).type)))) {
          throw new ApiError('支出明细或汇总不完整，请重新加载。');
        }
      }
      return {
        items: rows.map(mapItem), count: amount(result.count),
        expense: amount(result.sum), income: amount(result.sumIncome),
        transferOut: amount(result.sumTransferOut), transferIn: amount(result.sumTransferIn),
      };
    },
    async getItem(id: number) { return mapItem((await request(`/items/query/${id}`)).data); },
    async recognizeScreenshot(imageUrl: string, signal?: AbortSignal): Promise<ItemDraft> {
      const result = await request(screenshotPath, {
        method: 'POST', body: JSON.stringify({ imageUrl }), cache: 'no-store', signal,
      });
      const row = object(result.data);
      const day = typeof row.itemDate === 'string' ? row.itemDate : '';
      const time = row.itemTime ?? '';
      const date = new Date(day + 'T00:00:00Z');
      if (result.status !== 200 || row.type !== 0 || typeof row.item !== 'string' || !row.item.trim() ||
          typeof row.money !== 'number' || row.money <= 0 || !/^\d{1,9}(?:\.\d{1,2})?$/.test(String(row.money)) ||
          !/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day ||
          typeof time !== 'string' || (time !== '' && !/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(time)) ||
          typeof row.itemType !== 'string' || typeof row.payType !== 'string') {
        throw new ApiError('未能识别完整的交易信息，请换一张清晰的截图。');
      }
      // A preview can only create a new entry. Never attach the upload or accept an existing ID.
      return {
        item: row.item.trim(), money: row.money, itemDate: time ? day + ' ' + time : day,
        itemType: row.itemType, payType: row.payType, type: 0,
        address: typeof row.address === 'string' ? row.address : '深圳',
        remark: typeof row.remark === 'string' ? row.remark : '', imageUrl: '',
      };
    },
    async saveItem(draft: ItemDraft) {
      const data = {
        ...(draft.id !== undefined ? { id: draft.id } : {}), item: draft.item.trim(), itemType: draft.itemType,
        money: draft.money, type: draft.type, itemDate: draft.itemDate, remark: draft.remark,
        payType: draft.payType, address: draft.address, imageUrl: draft.imageUrl,
      };
      await write(draft.id === undefined ? '/items/create' : '/items/update', draft.id === undefined ? 'POST' : 'PUT', data);
    },
    async deleteItem(id: number) { await write('/items/delete', 'DELETE', { id: String(id) }); },
    async getDictionary(type: 'item_type' | 'pay_type'): Promise<DictionaryOption[]> {
      const result = await request(withQuery('/dictionaries/options/query', { type }));
      return array(result.data).map((value) => {
        const row = object(value);
        return { key: String(row.key ?? ''), value: String(row.value ?? '') };
      }).filter((row) => row.key !== '');
    },
    async getTotalReport(params: { year: string; month: string; day: string }): Promise<TotalReport> {
      const result = await request(withQuery('/items/reports/total/query', params));
      return {
        total: amount(result.total), yearTotal: amount(result.yearTotal), monthTotal: amount(result.monthTotal),
        dayTotal: amount(result.dayTotal), yearIncomeTotal: amount(result.yearIncomeTotal),
      };
    },
    async getMonthlyReport(year: string): Promise<MonthlyReport> {
      const result = await request(withQuery('/items/reports/monthly/query', { year }));
      return { months: array(result.key).map(String), expense: array(result.value).map(amount), income: array(result.value2).map(amount) };
    },
    async getCategoryReport(month: string): Promise<CategoryReport[]> {
      const result = await request(withQuery('/items/reports/by-type/query', { month }));
      return array(result.data).map((value) => {
        const row = object(value);
        return { name: String(row.key ?? '未分类'), amount: amount(row.value) };
      });
    },
  };
}

export type LifeApi = ReturnType<typeof createLifeApi>;
