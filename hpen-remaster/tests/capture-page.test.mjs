import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
const result=await build({entryPoints:['src/capture-page.ts'],bundle:true,format:'esm',write:false});
const {capturePageURL}=await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
test('portable capture page embeds resources with a nonce and no file navigation',async()=>{
  const html=await readFile('src/capture.html','utf8');
  const url=capturePageURL(html,'canvas{width:100%}','window.captureReady=true;','testNonce');
  assert.ok(url.startsWith('data:text/html;charset=utf-8;base64,'));
  const page=Buffer.from(url.split(',')[1],'base64').toString();
  assert.ok(page.includes("default-src 'none'"));
  assert.ok(page.includes("script-src 'nonce-testNonce'"));
  assert.ok(page.includes('<style nonce="testNonce">canvas{width:100%}</style>'));
  assert.ok(page.includes('<script nonce="testNonce">window.captureReady=true;</script>'));
  assert.ok(!page.includes('src="capture.js"'));
  assert.ok(!page.includes('href="capture.css"'));
});
