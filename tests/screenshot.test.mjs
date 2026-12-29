import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadTs } from './load-ts.mjs';

const { prepareScreenshot } = await loadTs('../src/utils/screenshot.ts');

test('unsupported, empty and excessive images are rejected before decoding', async () => {
  await assert.rejects(prepareScreenshot(new Blob(['svg'], { type: 'image/svg+xml' })), /PNG/);
  await assert.rejects(prepareScreenshot(new Blob([], { type: 'image/png' })), /PNG/);
  await assert.rejects(prepareScreenshot({ type: 'image/jpeg', size: 16 * 1024 * 1024 + 1 }), /过大/);
});

test('normal screenshots keep their bytes, large screenshots resize proportionately and release object URLs', async t => {
  const revoked = t.mock.method(URL, 'revokeObjectURL');
  globalThis.Image = class {
    naturalWidth = 1440;
    naturalHeight = 3200;
    async decode() {}
  };
  globalThis.FileReader = class {
    async readAsDataURL(blob) {
      this.result = 'data:' + blob.type + ';base64,' + Buffer.from(await blob.arrayBuffer()).toString('base64');
      this.onload();
    }
  };
  const dimensions = [];
  globalThis.document = {
    createElement: tag => {
      assert.equal(tag, 'canvas');
      return {
        getContext: () => ({ fillRect() {}, drawImage(_image, _x, _y, w, h) { dimensions.push([w, h]); } }),
        toBlob: (done, type) => done(new Blob(['jpeg'], { type })),
      };
    },
  };
  t.after(() => {
    delete globalThis.Image;
    delete globalThis.FileReader;
    delete globalThis.document;
  });
  assert.equal(await prepareScreenshot(new Blob(['png'], { type: 'image/png' })), 'data:image/png;base64,cG5n');
  assert.deepEqual(dimensions, []);
  const large = new Blob([new Uint8Array(2 * 1024 * 1024 + 1)], { type: 'image/png' });
  assert.equal(await prepareScreenshot(large), 'data:image/jpeg;base64,anBlZw==');
  assert.deepEqual(dimensions, [[1152, 2560]]);
  globalThis.Image.prototype.decode = async () => { throw new Error('invalid'); };
  await assert.rejects(prepareScreenshot(large), /无法读取截图/);
  assert.equal(revoked.mock.callCount(), 3);
});
