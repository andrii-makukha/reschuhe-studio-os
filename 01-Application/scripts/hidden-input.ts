export async function hidden(prompt: string): Promise<string> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('INTERACTIVE_INPUT_REQUIRED');
  process.stdout.write(prompt);
  const previousRaw = process.stdin.isRaw;
  process.stdin.setRawMode(true); process.stdin.setEncoding('utf8'); process.stdin.resume();
  return new Promise((resolve, reject) => {
    let value = '';
    const clean = () => { process.stdin.off('data', onData); process.stdin.setRawMode(previousRaw); process.stdin.pause(); process.stdout.write('\n'); };
    const onData = (chunk: string) => {
      for (const character of chunk) {
        if (character === '\u0003' || character === '\u0004') { clean(); reject(new Error('CANCELLED')); return; }
        if (character === '\r' || character === '\n') { clean(); resolve(value); return; }
        if (character === '\u007f' || character === '\b') { value = Array.from(value).slice(0,-1).join(''); continue; }
        if (character.codePointAt(0)! < 32) { clean(); reject(new Error('INVALID_INPUT')); return; }
        value += character;
        if (Buffer.byteLength(value,'utf8') > 512) { clean(); reject(new Error('INVALID_INPUT')); return; }
      }
    };
    process.stdin.on('data',onData);
  });
}
