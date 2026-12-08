import { pdf } from './pdf-fixture.mjs';

// Synthetic files only, for the disposable browser acceptance database.
export function memoFile(name = 'fixture.pdf', bytes = pdf('Synthetic memo attachment')) {
  return { name, mimeType: 'application/pdf', buffer: bytes };
}
export function memoMultipart(data, file = memoFile()) {
  return { command: { name: 'command.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) }, file };
}
export function memoCommand(request) {
  const match = request.postData()?.match(/name="command"[^\r\n]*\r\n[\s\S]*?\r\n\r\n([\s\S]*?)\r\n--/);
  if (!match) throw new Error('Expected multipart command part');
  return JSON.parse(match[1]);
}
