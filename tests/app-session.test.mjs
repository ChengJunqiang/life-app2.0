import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { compile, createRenderer, nextTick } from 'vue';
import { parse } from 'vue/compiler-sfc';

test('password login after invalidating a saved session replaces the form with the ledger and navigation', async () => {
  const source = await readFile(new URL('../src/App.vue', import.meta.url), 'utf8');
  const { descriptor } = parse(source);
  const render = compile(descriptor.template.content, {
    isCustomElement: tag => tag.endsWith('View') || tag === 'BiometricDialog',
  });

  // Exercise Vue's actual branch patching in memory, with child views as leaf nodes.
  const node = tag => ({ tag, style: {}, children: [] });
  const { createApp } = createRenderer({
    createElement: node, createText: () => node('#text'), createComment: () => node('#comment'),
    setText() {}, setElementText() {}, patchProp() {},
    parentNode: el => el.parent,
    nextSibling: el => el.parent.children[el.parent.children.indexOf(el) + 1],
    insert(el, parent, anchor) {
      el.parent = parent;
      parent.children.splice(anchor ? parent.children.indexOf(anchor) : parent.children.length, 0, el);
    },
    remove(el) { el.parent.children.splice(el.parent.children.indexOf(el), 1); },
  });
  const root = node('root');
  const app = createApp({
    render,
    data: () => ({
      session: null, api: null, sessionGeneration: 1, online: true, bio: {}, activeTab: 'items',
      serverUrl: '', loginNotice: '', canUseItems: true, canAnalyze: true, hideIncome: true, statisticsVisited: false,
    }),
    methods: { passwordLogin() {}, logout() {}, showStatistics() {} },
  });
  const vm = app.mount(root);
  const shell = root.children.find(el => el.tag === 'div');
  const main = () => shell.children.find(el => el.tag === 'main');
  const login = main();
  assert.ok(login.children.some(el => el.tag === 'LoginView'));

  // clearSession advanced the generation once. startSession advances it again.
  vm.sessionGeneration++;
  vm.api = {};
  vm.session = { user: { id: 1, name: 'Alice', isAdmin: 1 } };
  await nextTick();
  assert.ok(!shell.children.includes(login));
  assert.ok(main().children.some(el => el.tag === 'ItemsView'));
  assert.ok(shell.children.some(el => el.tag === 'nav'));

  // Coffee uses the session's own linked account, independently of ledger rights.
  vm.activeTab = 'coffee';
  vm.canUseItems = false;
  vm.canAnalyze = false;
  await nextTick();
  assert.ok(main().children.some(el => el.tag === 'CoffeeView'));
  assert.ok(!main().children.some(el => el.tag === 'ItemsView'));
  vm.bio.locked = true;
  await nextTick();
  assert.ok(!main().children.some(el => el.tag === 'CoffeeView'));
  app.unmount();
});
