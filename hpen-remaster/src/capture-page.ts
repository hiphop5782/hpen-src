// Keep the selection page independent of file:// navigation in portable builds.
export function capturePageURL(html:string,css:string,script:string,nonce:string) {
  const policy=`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src data:`;
  const page=html
    .replace(/content="default-src[^"]*"/,`content="${policy}"`)
    .replace('<link rel="stylesheet" href="capture.css">',`<style nonce="${nonce}">${css.replace(/<\/style/gi,'<\\/style')}</style>`)
    .replace('<script src="capture.js"></script>',`<script nonce="${nonce}">${script.replace(/<\/script/gi,'<\\/script')}</script>`);
  return `data:text/html;charset=utf-8;base64,${Buffer.from(page).toString('base64')}`;
}
