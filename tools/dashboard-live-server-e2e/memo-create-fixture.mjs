import { pdf } from './pdf-fixture.mjs';

// Synthetic files only, for the disposable browser acceptance database.
export function memoFile(name = 'fixture.pdf', bytes = pdf('Synthetic memo attachment')) {
  return { name, mimeType: 'application/pdf', buffer: bytes };
}
export function memoMultipart(data, file = memoFile()) {
  return { command: { name: 'command.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) }, file };
}
// Chromium's network events may omit uploaded Blob bodies. Observe the
// actual FormData before native fetch serializes it; leave its bytes untouched.
// The optional fault discards a successful response AFTER the real server
// commits, without replaying or reconstructing the multipart request.
export async function captureMemoCreates(page, loseFirstResponse = false) {
  await page.evaluate(lose => {
    const nativeFetch = window.fetch;
    const state = { commands: [], files: [], committed: null };
    window.__memoCreateCapture = state;
    window.fetch = async function(input, init) {
      const url = new URL(typeof input === 'string' ? input : input.url, location.href);
      if (url.pathname !== '/api/internal/notes' || init?.method !== 'POST' || !(init.body instanceof FormData)) {
        return nativeFetch.call(window, input, init);
      }
      const command = init.body.get('command');
      state.commands.push(JSON.parse(await command.text()));
      state.files.push(await Promise.all(init.body.getAll('file').map(async file => ({
        name: file.name, type: file.type, bytes: Array.from(new Uint8Array(await file.arrayBuffer())),
      }))));
      const response = await nativeFetch.call(window, input, init);
      if (lose && state.commands.length === 1 && response.ok) {
        state.committed = await response.clone().json();
        throw new TypeError('Synthetic loss of committed response');
      }
      return response;
    };
    state.restore = () => { window.fetch = nativeFetch; };
  }, loseFirstResponse);
}
export function readMemoCreates(page) {
  return page.evaluate(() => {
    const { commands, files, committed } = window.__memoCreateCapture;
    return { commands, files, committed };
  });
}
export function stopMemoCapture(page) {
  return page.evaluate(() => {
    window.__memoCreateCapture?.restore();
    delete window.__memoCreateCapture;
  });
}
