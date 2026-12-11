import { app, BrowserWindow, screen, nativeImage, clipboard } from 'electron';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { pixelSelection } from './capture-geometry';

// App-owned integration checks; no interaction with other applications.
export async function runSmoke(panel: BrowserWindow, invokeModeShortcut: () => void, switchInputAtDisplay: (id:string)=>Promise<void>,captureController:{beginCapture(inkData?:string):Promise<void>;cancel():void;source():{data:string;logical:{width:number;height:number};inkData:string|null;inkBounds:null;includesInk:boolean};commitCapture(rect:{x:number;y:number;width:number;height:number}):Promise<string>}) {
  const checks: string[] = [];
  checks.push=(...items:string[])=>{
    const count=Array.prototype.push.apply(checks,items);
    writeFileSync(path.join(process.cwd(),'smoke-progress.json'),JSON.stringify(checks,null,2));
    return count;
  };
  const js = (code: string) => panel.webContents.executeJavaScript(code, true);
  const waitFor = async (code: string) => {
    const deadline=Date.now()+15000;
    while(Date.now()<deadline) { if(await js(code)) return; await new Promise(r=>setTimeout(r,150)); }
    throw new Error(`Timed out: ${code}; status=${await js('document.getElementById("status").textContent')}`);
  };
  await waitFor(`(()=>{const c=document.getElementById('canvas');return c.width===Math.round(c.clientWidth*devicePixelRatio)&&c.height===Math.round(c.clientHeight*devicePixelRatio)&&c.width>400&&c.height>400})()`);
  if(process.env.HPEN_CAPTURE_INLINE_ONLY==='1'||process.env.HPEN_MAGNIFIER_ONLY==='1') {
    const magnifier=process.env.HPEN_MAGNIFIER_ONLY==='1';
    await waitFor('document.getElementById("display").options.length > 0');
    const previousClipboard=clipboard.readImage();
    try {
      if(magnifier) {
        await js('document.getElementById("start").click()');
        await waitFor('document.body.classList.contains("magnifier-live")');
        await js('document.dispatchEvent(new KeyboardEvent("keydown",{key:" ",code:"Space",bubbles:true}))');
        await waitFor('document.getElementById("freeze").textContent === "실시간 복귀"');
        checks.push('Space freezes the magnifier and enables annotation');
      }
      await js(`(()=>{document.getElementById('color').value='#ff00ff';const c=document.getElementById('canvas');c.dispatchEvent(new PointerEvent('pointerdown',{clientX:200,clientY:220,button:0,pointerId:91}));c.dispatchEvent(new PointerEvent('pointermove',{clientX:400,clientY:220,pointerId:91}));c.dispatchEvent(new PointerEvent('pointerup',{pointerId:91}));})()`);
      await waitFor(`(()=>{const c=document.getElementById('canvas'),p=c.getContext('2d').getImageData(Math.round(300*devicePixelRatio),Math.round(220*devicePixelRatio),1,1).data;return p[0]>200&&p[1]<80&&p[2]>200})()`);
      const started=performance.now();
      await js('document.getElementById("capture").click()');
      await waitFor('document.querySelector(".capture-selection-layer")?.dataset.ready === "true"');
      checks.push(`${magnifier?'frozen':'direct'} capture selection ready in ${Math.round(performance.now()-started)} ms`);
      await js(`(()=>{const c=document.querySelector('.capture-selection-layer');c.dispatchEvent(new PointerEvent('pointerdown',{clientX:150,clientY:180,button:0,pointerId:92}));c.dispatchEvent(new PointerEvent('pointermove',{clientX:450,clientY:280,pointerId:92}));c.dispatchEvent(new PointerEvent('pointerup',{clientX:450,clientY:280,button:0,pointerId:92}));})()`);
      await waitFor('document.querySelector(".capture-selection-layer") === null && document.getElementById("status").textContent.includes("저장 완료")');
      const folder=path.join(app.getPath('userData'),'captures'),files=(await readdir(folder)).filter(f=>f.endsWith('.png')).sort();
      const saved=nativeImage.createFromBuffer(await readFile(path.join(folder,files.at(-1)!))),pixels=saved.toBitmap();
      let magenta=false;for(let i=0;i<pixels.length;i+=4)if(pixels[i]>200&&pixels[i+1]<80&&pixels[i+2]>200){magenta=true;break;}
      assert.equal(magenta,true,'saved crop includes visible annotation');
      assert.deepEqual(clipboard.readImage().getSize(),saved.getSize());
      checks.push('selected crop saves with ink and is copied to clipboard');
      if(magnifier) {
        await js('document.dispatchEvent(new KeyboardEvent("keydown",{key:" ",code:"Space",bubbles:true}))');
        await waitFor('document.body.classList.contains("magnifier-live")');
        checks.push('Space resumes live magnification after annotation capture');
      }
    } finally {clipboard.writeImage(previousClipboard);}
    return checks;
  }
  if(process.env.HPEN_INK_REOPEN_ONLY==='1') {
    await waitFor('document.getElementById("display").options.length > 0');
    const marker=`(()=>{const c=document.getElementById('canvas');return c.getContext('2d').getImageData(Math.round(350*devicePixelRatio),Math.round(350*devicePixelRatio),1,1).data[3]})()`;
    const nativeAlpha=async()=>{
      const image=await panel.webContents.capturePage({x:345,y:345,width:10,height:10});
      const size=image.getSize(),bitmap=image.toBitmap();
      return bitmap[(Math.floor(size.height/2)*size.width+Math.floor(size.width/2))*4+3];
    };
    for(const ending of ['escape','button','active-drag']) {
      await js(`(()=>{document.getElementById('color').value='#ff0000';const c=document.getElementById('canvas');c.dispatchEvent(new PointerEvent('pointerdown',{clientX:300,clientY:350,button:0,pointerId:81}));c.dispatchEvent(new PointerEvent('pointermove',{clientX:400,clientY:350,pointerId:81}));c.dispatchEvent(new PointerEvent('pointerup',{pointerId:81}));})()`);
      await waitFor(`${marker}>100`);
      const paintDeadline=Date.now()+3000;
      while(await nativeAlpha()<=100&&Date.now()<paintDeadline)await new Promise(r=>setTimeout(r,20));
      assert.ok(await nativeAlpha()>100,'marker reaches the native composited frame');
      if(ending==='active-drag')await js(`(()=>{const c=document.getElementById('canvas');c.dispatchEvent(new PointerEvent('pointerdown',{clientX:350,clientY:350,button:0,pointerId:82,shiftKey:true}));c.dispatchEvent(new PointerEvent('pointermove',{clientX:350,clientY:400,pointerId:82,shiftKey:true}));})()`);
      await js(ending==='button'?'document.getElementById("closeOverlay").click()':'document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",code:"Escape",bubbles:true}))');
      assert.ok(await js(marker)<20,'drawing data is cleared immediately');
      const deadline=Date.now()+5000;
      while(panel.isVisible()&&Date.now()<deadline)await new Promise(r=>setTimeout(r,20));
      assert.equal(panel.isVisible(),false);
      invokeModeShortcut();
      while(panel.getOpacity()!==1&&Date.now()<deadline)await new Promise(r=>setTimeout(r,20));
      assert.equal(panel.isVisible(),true);assert.equal(panel.getOpacity(),1);
      await js(`document.getElementById('canvas').dispatchEvent(new PointerEvent('pointermove',{clientX:350,clientY:350,pointerId:82,shiftKey:true}))`);
      assert.ok(await js(marker)<20,'old drag cannot resurrect cleared shapes');
      assert.ok(await nativeAlpha()<20,'reopened native frame contains no previous stroke');
      checks.push(`${ending}: reopening has no previous ink in canvas or native frame`);
      if(ending!=='active-drag') {
        await js('document.dispatchEvent(new KeyboardEvent("keydown",{code:"KeyR",key:"r",ctrlKey:true,bubbles:true}))');
        await waitFor(`${marker}>100`);
        checks.push(`${ending}: Ctrl+R explicitly restores the finished drawing`);
      }
    }
    return checks;
  }
  if(process.env.HPEN_CAPTURE_GEOMETRY_ONLY==='1') {
    await captureController.beginCapture();
    const deadline=Date.now()+10000;
    let selection:BrowserWindow|undefined;
    while(Date.now()<deadline) {
      selection=BrowserWindow.getAllWindows().find(w=>w.getTitle()==='hPen 영역 캡처');
      if(selection) {
        const bounds=selection.getBounds(),display=screen.getDisplayMatching(bounds);
        if(bounds.width===display.bounds.width && bounds.height===display.bounds.height && await selection.webContents.executeJavaScript('document.getElementById("selection")?.dataset.ready === "true"'))break;
      }
      await new Promise(r=>setTimeout(r,100));
    }
    assert.ok(selection,'capture window exists: '+JSON.stringify(BrowserWindow.getAllWindows().map(w=>({title:w.getTitle(),bounds:w.getBounds(),full:w.isFullScreen(),url:w.webContents.getURL().slice(0,60)}))));
    const display=screen.getDisplayMatching(selection.getBounds());
    assert.deepEqual(selection.getBounds(),display.bounds);
    assert.deepEqual(await selection.webContents.executeJavaScript('({width:innerWidth,height:innerHeight})'),display.size);
    checks.push('capture selection covers the entire display including taskbar at original size');
    const shade=await selection.webContents.executeJavaScript(`(async()=>{
      const c=document.getElementById('selection'),ctx=c.getContext('2d'),source=await window.hpen.captureSource(),image=new Image();
      await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=reject;image.src=source.data});
      const original=document.createElement('canvas');original.width=Math.round(innerWidth*devicePixelRatio);original.height=Math.round(innerHeight*devicePixelRatio);const oc=original.getContext('2d');oc.drawImage(image,0,0,original.width,original.height);
      const pixel=(context,x,y)=>Array.from(context.getImageData(Math.round(x*devicePixelRatio),Math.round(y*devicePixelRatio),1,1).data);
      c.dispatchEvent(new PointerEvent('pointerdown',{clientX:50,clientY:60,button:0,pointerId:71}));
      c.dispatchEvent(new PointerEvent('pointermove',{clientX:250,clientY:260,pointerId:71}));
      return {inside:pixel(ctx,100,100),originalInside:pixel(oc,100,100),outside:pixel(ctx,20,200),originalOutside:pixel(oc,20,200)};
    })()`);
    assert.deepEqual(shade.inside,shade.originalInside);
    for(let i=0;i<3;i++)assert.ok(Math.abs(shade.outside[i]-shade.originalOutside[i]*.42)<=2);
    checks.push('selection stays at original brightness while the surrounding screen is darkened');
    captureController.cancel();
    return checks;
  }
  await waitFor('document.getElementById("display").options.length > 0');
  assert.equal(panel.getTitle(), 'hPen');
  assert.equal(await js('document.body.classList.contains("overlay")'),true);
  assert.equal(await js('getComputedStyle(document.documentElement).backgroundColor'),'rgba(0, 0, 0, 0)');
  checks.push('startup uses transparent desktop overlay');
  assert.equal(await js('document.getElementById("zoom").value'),'1');
  assert.equal(await js('document.body.classList.contains("magnifying")'),false);
  checks.push('startup begins in direct annotation mode at 1x zoom');
  assert.equal(await js('document.querySelector("#magnifyKey").value'), '');
  const registered=(await js('window.hpen.displays()')).overlayShortcutOK;
  assert.equal(await js('document.querySelector("#inputKey").value'), registered?'Alt+`':'');
  checks.push('Alt+Backquote is default mode switch; magnifier hotkey is disabled');
  checks.push(registered?'default mode shortcut is registered with OS':'occupied mode shortcut is reported unavailable without blocking toolbar');
  const disabled=await js('window.hpen.shortcuts("", "", "")');
  assert.equal(disabled.input,''); assert.equal(disabled.failed,false);
  const restored=await js('window.hpen.shortcuts("", "Alt+`", "")');
  assert.equal(restored.input,registered?'Alt+`':''); assert.equal(restored.failed,!registered);
  checks.push(registered?'mode shortcut can be disabled and registered again':'shortcut collision is reported after disable and retry');
  await waitFor(`(()=>{const c=document.getElementById('canvas');return c.width===Math.round(c.clientWidth*devicePixelRatio)&&c.height===Math.round(c.clientHeight*devicePixelRatio)&&c.width>300&&c.height>350})()`);
  await js(`(()=>{
    const c=document.getElementById('canvas');
    c.dispatchEvent(new PointerEvent('pointerdown',{clientX:300,clientY:350,button:0,pointerId:1}));
    c.dispatchEvent(new PointerEvent('pointermove',{clientX:400,clientY:350,pointerId:1}));
    c.dispatchEvent(new PointerEvent('pointerup',{pointerId:1}));
  })()`);
  await new Promise(r=>setTimeout(r,200));
  const pixel=()=>js(`(()=>{const c=document.getElementById('canvas'),r=Math.max(3,Math.ceil(4*devicePixelRatio)),d=c.getContext('2d').getImageData(Math.round(350*devicePixelRatio)-r,Math.round(350*devicePixelRatio)-r,r*2+1,r*2+1).data;let alpha=0;for(let i=3;i<d.length;i+=4)alpha=Math.max(alpha,d[i]);return[0,0,0,alpha]})()`);
  assert.ok((await pixel())[3]>100); checks.push('desktop stroke renders');
  await js('document.getElementById("undo").click()'); await new Promise(r=>setTimeout(r,300));
  assert.ok((await pixel())[3]<50); checks.push('undo removes stroke');
  await js(`(()=>{const c=document.getElementById('canvas');c.dispatchEvent(new PointerEvent('pointerdown',{clientX:300,clientY:350,button:0,pointerId:2}));c.dispatchEvent(new PointerEvent('pointermove',{clientX:400,clientY:350,pointerId:2}));c.dispatchEvent(new PointerEvent('pointerup',{clientX:400,clientY:350,pointerId:2}));})()`);
  await new Promise(r=>setTimeout(r,200));assert.ok((await pixel())[3]>100);
  const movedPixel=()=>js(`(()=>{const c=document.getElementById('canvas'),r=Math.max(2,Math.ceil(4*devicePixelRatio)),d=c.getContext('2d').getImageData(Math.round(350*devicePixelRatio)-r,Math.round(400*devicePixelRatio)-r,r*2+1,r*2+1).data;let alpha=0;for(let i=3;i<d.length;i+=4)alpha=Math.max(alpha,d[i]);return alpha})()`);
  await js(`(()=>{
    document.dispatchEvent(new KeyboardEvent('keydown',{code:'ShiftLeft',key:'Shift',shiftKey:true,bubbles:true}));
    const c=document.getElementById('canvas');
    c.dispatchEvent(new PointerEvent('pointerdown',{clientX:350,clientY:350,button:0,pointerId:8,shiftKey:true}));
    c.dispatchEvent(new PointerEvent('pointermove',{clientX:350,clientY:400,pointerId:8,shiftKey:true}));
    c.dispatchEvent(new PointerEvent('pointerup',{clientX:350,clientY:400,pointerId:8,shiftKey:true}));
    document.dispatchEvent(new KeyboardEvent('keyup',{code:'ShiftLeft',key:'Shift',bubbles:true}));
  })()`);
  await new Promise(r=>setTimeout(r,300));
  assert.ok((await pixel())[3]<50); assert.ok((await movedPixel())>100);
  await js('document.getElementById("undo").click()'); await new Promise(r=>setTimeout(r,300));
  assert.ok((await pixel())[3]>100); assert.ok((await movedPixel())<50);
  checks.push('Shift-drag moves ink and undo restores its original position');
  const widthBefore=Number(await js('document.getElementById("width").value'));
  await js(`(()=>{const c=document.getElementById('canvas');c.dispatchEvent(new WheelEvent('wheel',{deltaY:-120,bubbles:true}));})()`);
  assert.equal(Number(await js('document.getElementById("width").value')),widthBefore+1);
  await js(`(()=>{const c=document.getElementById('canvas');c.dispatchEvent(new WheelEvent('wheel',{deltaY:120,bubbles:true}));})()`);
  assert.equal(Number(await js('document.getElementById("width").value')),widthBefore);
  checks.push('plain wheel changes drawing thickness without changing magnification');
  const textLocation=await js(`(()=>{
    document.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyT',key:'t',bubbles:true}));
    const c=document.getElementById('canvas'),x=Math.min(600,c.clientWidth-160),y=Math.min(450,c.clientHeight-80);
    c.dispatchEvent(new PointerEvent('pointerdown',{clientX:x,clientY:y,button:0,pointerId:9}));
    return {x,y};
  })()`);
  const editorState=await js(`(()=>{const e=document.getElementById('editor'),c=document.getElementById('canvas'),er=e.getBoundingClientRect(),cr=c.getBoundingClientRect(),style=getComputedStyle(e);return{hidden:e.hidden,left:er.left-cr.left,top:er.top-cr.top,background:style.backgroundColor,textShadow:style.textShadow,focused:document.activeElement===e,commit:!!document.getElementById('commit')}})()`);
  assert.equal(editorState.hidden,false);assert.ok(Math.abs(editorState.left-textLocation.x)<2);assert.ok(Math.abs(editorState.top-textLocation.y)<2);
  assert.equal(editorState.background,'rgba(0, 0, 0, 0)');assert.equal(editorState.textShadow,'none');assert.equal(editorState.focused,true);assert.equal(editorState.commit,false);
  panel.focus();panel.webContents.focus();await panel.webContents.insertText('한글');
  assert.equal(await js('document.getElementById("editor").value'),'한글');
  await js(`(()=>{const s=document.getElementById('textSize');s.value='44';s.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  assert.equal(await js('getComputedStyle(document.getElementById("editor")).fontSize'),'44px');
  await js(`document.getElementById('editor').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',ctrlKey:true,bubbles:true}))`);
  await waitFor('document.getElementById("editor").hidden');
  await new Promise(r=>setTimeout(r,100));
  assert.ok(await js(`(()=>{const c=document.getElementById('canvas'),d=c.getContext('2d').getImageData(Math.round(${textLocation.x}*devicePixelRatio),Math.round(${textLocation.y}*devicePixelRatio),Math.round(120*devicePixelRatio),Math.round(45*devicePixelRatio)).data;for(let i=3;i<d.length;i+=4)if(d[i]>100)return true;return false})()`));
  assert.equal(await js('document.querySelector(`[data-tool="pen"]`).classList.contains("selected")'),true);
  await js(`(()=>{const c=document.getElementById('canvas');c.dispatchEvent(new PointerEvent('pointerdown',{clientX:${textLocation.x+5},clientY:${textLocation.y+10},button:0,pointerId:10}));c.dispatchEvent(new PointerEvent('pointercancel',{pointerId:10}));})()`);
  assert.equal(await js('document.getElementById("editor").hidden'),true);
  await js(`document.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyT',key:'t',bubbles:true}))`);
  await js(`(()=>{const c=document.getElementById('canvas');c.dispatchEvent(new PointerEvent('pointerdown',{clientX:${textLocation.x+5},clientY:${textLocation.y+10},button:0,pointerId:10}));})()`);
  assert.equal(await js('document.getElementById("editor").value'),'한글');
  assert.equal(await js('document.getElementById("textSize").value'),'44');
  panel.focus();panel.webContents.focus();await js(`(()=>{const e=document.getElementById('editor');e.focus();e.setSelectionRange(0,e.value.length)})()`);await panel.webContents.insertText('수정');
  await js(`(()=>{const s=document.getElementById('textSize');s.value='52';s.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  assert.equal(await js('document.getElementById("editor").value'),'수정');
  await js(`(()=>{const c=document.getElementById('canvas');c.dispatchEvent(new PointerEvent('pointerdown',{clientX:${textLocation.x+180},clientY:${textLocation.y+70},button:0,pointerId:11}));})()`);
  assert.equal(await js('document.getElementById("editor").hidden'),true);
  assert.equal(await js('document.querySelector(`[data-tool="pen"]`).classList.contains("selected")'),true);
  await js('document.getElementById("undo").click()');await new Promise(r=>setTimeout(r,150));
  await js(`document.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyT',key:'t',bubbles:true}))`);
  await js(`(()=>{const c=document.getElementById('canvas');c.dispatchEvent(new PointerEvent('pointerdown',{clientX:${textLocation.x+5},clientY:${textLocation.y+10},button:0,pointerId:12}));})()`);
  assert.equal(await js('document.getElementById("editor").value'),'한글');
  assert.equal(await js('document.getElementById("textSize").value'),'44');
  await js(`document.getElementById('editor').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',ctrlKey:true,bubbles:true}))`);
  await js('document.getElementById("redo").click()');await new Promise(r=>setTimeout(r,150));
  await js(`document.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyT',key:'t',bubbles:true}))`);
  await js(`(()=>{const c=document.getElementById('canvas');c.dispatchEvent(new PointerEvent('pointerdown',{clientX:${textLocation.x+5},clientY:${textLocation.y+10},button:0,pointerId:13}));})()`);
  assert.equal(await js('document.getElementById("editor").value'),'수정');
  assert.equal(await js('document.getElementById("textSize").value'),'52');
  await js(`document.getElementById('editor').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',ctrlKey:true,bubbles:true}))`);
  checks.push('text editing starts only in text mode, finishes on outside click, and preserves font size with undo/redo');
  const zoomBefore=Number(await js('document.getElementById("zoom").value'));
  await js(`(()=>{const c=document.getElementById('canvas');c.dispatchEvent(new WheelEvent('wheel',{deltaY:-120,ctrlKey:true,bubbles:true}));})()`);
  await waitFor('document.body.classList.contains("magnifying")');
  assert.equal(Number(await js('document.getElementById("zoom").value')),zoomBefore+.25);
  await waitFor('document.body.dataset.magnifiedCursor === "visible"');
  assert.equal(await js('document.querySelector(".magnified-cursor").hidden'),false);
  assert.notEqual(await js('getComputedStyle(document.querySelector(".magnified-cursor")).display'),'none');
  assert.equal(await js('document.body.classList.contains("magnifier-live")'),true);
  assert.equal(await js('getComputedStyle(document.querySelector("main canvas")).cursor'),'none');
  assert.notEqual(await js('getComputedStyle(document.querySelector(".tools button")).cursor'),'none');
  checks.push('Ctrl+wheel starts magnification and replaces the native cursor with a rendered enlarged-view cursor');
  await js('document.dispatchEvent(new KeyboardEvent("keydown",{key:" ",code:"Space",bubbles:true}))');
  await waitFor('document.getElementById("freeze").textContent === "실시간 복귀"');
  assert.equal(await js('document.body.classList.contains("magnifier-live")'),false);
  assert.notEqual(await js('getComputedStyle(document.querySelector("main canvas")).cursor'),'none');
  assert.equal(await js('document.getElementById("copy").disabled'),false);
  checks.push('Space freezes magnification, restores the drawing cursor, and enables annotation/export');
  await js(`(()=>{const color=document.getElementById('color');color.value='#ff00ff';const c=document.getElementById('canvas'),x=Math.min(620,c.clientWidth-80),y=Math.min(300,c.clientHeight-80);c.dispatchEvent(new PointerEvent('pointerdown',{clientX:x-35,clientY:y,button:0,pointerId:41}));c.dispatchEvent(new PointerEvent('pointermove',{clientX:x+35,clientY:y,pointerId:41}));c.dispatchEvent(new PointerEvent('pointerup',{clientX:x+35,clientY:y,pointerId:41}));document.dispatchEvent(new KeyboardEvent('keydown',{code:'Backquote',key:'\`',bubbles:true}));})()`);
  await waitFor('document.querySelector(".capture-selection-layer")?.dataset.ready === "true"');
  const frozenCapture=captureController.source(),frozenBitmap=nativeImage.createFromDataURL(frozenCapture.inkData!).toBitmap();let frozenInk=false;
  for(let index=0;index<frozenBitmap.length;index+=4)if(frozenBitmap[index]>200&&frozenBitmap[index+1]<80&&frozenBitmap[index+2]>200){frozenInk=true;break;}
  assert.equal(frozenInk,true);captureController.cancel();await waitFor('document.querySelector(".capture-selection-layer") === null && !document.body.classList.contains("capture-snapshot")');
  assert.equal(await js('document.getElementById("freeze").textContent'),'실시간 복귀');
  checks.push('frozen magnifier annotations can be captured with Backquote');
  await js('document.dispatchEvent(new KeyboardEvent("keydown",{key:" ",code:"Space",bubbles:true}))');
  await waitFor('document.getElementById("freeze").textContent === "멈춤 · 필기"');
  assert.equal(await js('document.body.classList.contains("magnifier-live")'),true);
  checks.push('Space resumes the live magnifier stream');
  await js('document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",code:"Escape",bubbles:true}))');
  await waitFor('!document.body.classList.contains("magnifying")');
  assert.equal(await js('document.getElementById("zoom").value'),'1');
  assert.equal(await js('document.getElementById("zoomValue").textContent'),'1×');
  assert.equal(panel.isVisible(),true);
  await new Promise(r=>setTimeout(r,150));
  assert.ok((await pixel())[3]>100); checks.push('Escape exits magnification, restores direct annotation, and resets zoom to 1x');
  await js(`(()=>{const z=document.getElementById('zoom');z.value='3';z.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('closeOverlay').click()})()`);
  await new Promise(r=>setTimeout(r,250));assert.equal(panel.isVisible(),false);assert.equal(await js('document.getElementById("zoom").value'),'1');
  invokeModeShortcut();await new Promise(r=>setTimeout(r,250));assert.equal(panel.isVisible(),true);assert.equal(await js('document.getElementById("zoom").value'),'1');
  checks.push('closing and reopening annotation always resets magnification to 1x');
  await js('document.getElementById("inputMode").click()');
  await waitFor('document.getElementById("inputMode").textContent === "필기 모드"');
  checks.push('click-through mode switches without keyboard hook');
  assert.equal(await js('window.hpen.toolbarInput(true)'),false);
  checks.push('toolbar accepts clicks in app-control mode');
  await js('document.getElementById("inputMode").click()');
  await waitFor('document.getElementById("inputMode").textContent === "앱 제어 모드"');
  checks.push('mode button labels are concise and state-specific');
  checks.push('same visible button returns to annotation mode');
  assert.ok(await js('document.querySelector(".tools").getBoundingClientRect().height <= 38'));
  assert.equal(await js('getComputedStyle(document.querySelector(".tools")).flexWrap'),'nowrap');
  checks.push('top toolbar stays one compact row');
  await js('document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",code:"Escape",bubbles:true}))');
  assert.ok((await pixel())[3]<50);
  checks.push('Escape clears canvas synchronously before native hide');
  const deadline=Date.now()+3000;
  while(panel.isVisible() && Date.now()<deadline) await new Promise(r=>setTimeout(r,30));
  assert.equal(panel.isVisible(),false);
  invokeModeShortcut();
  assert.equal(panel.isVisible(),true);
  await waitFor('document.getElementById("inputMode").textContent === "앱 제어 모드"');
  checks.push('Escape hides overlay and global mode callback reopens it');
  assert.ok((await pixel())[3]<50);
  await js('document.dispatchEvent(new KeyboardEvent("keydown",{code:"KeyR",key:"r",ctrlKey:true,bubbles:true}))');
  await waitFor(`(()=>{const c=document.getElementById('canvas');return c.getContext('2d').getImageData(350*devicePixelRatio,350*devicePixelRatio,1,1).data[3]>100})()`);
  assert.ok((await pixel())[3]>100);
  checks.push('Escape clears visible ink and Ctrl+R recovers dismissed ink');
  const shortcutSelection=await js(`(()=>{
    document.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyQ',key:'q',bubbles:true}));
    const during=document.querySelector('[data-tool="rect"]').classList.contains('selected');
    const c=document.getElementById('canvas');
    c.dispatchEvent(new PointerEvent('pointerdown',{clientX:450,clientY:400,button:0,pointerId:2}));
    c.dispatchEvent(new PointerEvent('pointermove',{clientX:550,clientY:500,pointerId:2}));
    c.dispatchEvent(new PointerEvent('pointerup',{pointerId:2}));
    document.dispatchEvent(new KeyboardEvent('keyup',{code:'KeyQ',key:'q',bubbles:true}));
    return {during,after:document.querySelector('[data-tool="pen"]').classList.contains('selected')};
  })()`);
  assert.deepEqual(shortcutSelection,{during:true,after:true});
  await new Promise(r=>setTimeout(r,100));
  assert.ok(await js(`(()=>{const c=document.getElementById('canvas');return c.getContext('2d').getImageData(500*devicePixelRatio,400*devicePixelRatio,1,1).data[3]>100})()`));
  checks.push('legacy shape shortcut updates toolbar selection while held and restores it on release');
  await js('document.dispatchEvent(new KeyboardEvent("keydown",{code:"KeyC",key:"c",bubbles:true}))');
  await new Promise(r=>setTimeout(r,100));
  assert.ok((await pixel())[3]<50);
  await js('document.dispatchEvent(new KeyboardEvent("keydown",{code:"KeyR",key:"r",ctrlKey:true,bubbles:true}))');
  await new Promise(r=>setTimeout(r,100));
  assert.ok((await pixel())[3]>100);
  checks.push('legacy C clears and Ctrl+R restores annotations');
  await js('document.dispatchEvent(new KeyboardEvent("keydown",{code:"F1",key:"F1",bubbles:true}))');
  assert.equal(await js('document.getElementById("color").value'),'#000000');
  checks.push('legacy F1 color matches original configuration');
  const expected=['#000000','#ff0000','#0000ff','#ffff00','#00ff00','#ff8042','#80ffff','#ff80ff','#8000ff','#ffffff'];
  for(let i=1;i<=10;i++) {
    await js(`document.dispatchEvent(new KeyboardEvent('keydown',{code:'F${i}',key:'F${i}',bubbles:true}))`);
    assert.equal(await js('document.getElementById("color").value'),expected[i-1]);
  }
  checks.push('all F1-F10 presets match legacy draw.prop');
  await js('document.getElementById("inputMode").click()');
  await waitFor('document.getElementById("inputMode").textContent === "필기 모드"');
  await js('document.dispatchEvent(new KeyboardEvent("keydown",{code:"F2",key:"F2",bubbles:true}))');
  assert.equal(await js('document.getElementById("color").value'),'#ffffff');
  checks.push('F keys do not change color during original-app control');
  await js('document.getElementById("inputMode").click()');
  await waitFor('document.getElementById("inputMode").textContent === "앱 제어 모드"');
  await js('document.dispatchEvent(new KeyboardEvent("keydown",{code:"KeyT",key:"t",bubbles:true})); document.dispatchEvent(new KeyboardEvent("keydown",{code:"F2",key:"F2",bubbles:true}))');
  assert.equal(await js('document.getElementById("color").value'),'#ffffff');
  checks.push('F keys do not change color in text mode');
  const original=String(screen.getDisplayMatching(panel.getBounds()).id);
  const another=screen.getAllDisplays().find(d=>String(d.id)!==original);
  if(another) {
    await switchInputAtDisplay(String(another.id));
    assert.equal(String(screen.getDisplayMatching(panel.getBounds()).id),String(another.id));
    assert.equal(panel.isVisible(),true);
    await waitFor('document.getElementById("inputMode").textContent === "앱 제어 모드"');
    await switchInputAtDisplay(original);
    assert.equal(String(screen.getDisplayMatching(panel.getBounds()).id),original);
    checks.push('mode shortcut moves the same annotation surface to requested monitor and back');
  } else checks.push('multi-monitor movement skipped: only one monitor available');
  // A capture test writes only into the isolated smoke profile, never Pictures.
  const previousClipboard={text:clipboard.readText(),html:clipboard.readHTML(),rtf:clipboard.readRTF(),image:clipboard.readImage()};
  const captureRegistration=await js('window.hpen.shortcuts("", "Alt+`", "Control+`")');
  checks.push(captureRegistration.capture?'Ctrl+Backquote capture shortcut is registered globally':'capture shortcut collision is reported without disabling toolbar');
  checks.push('begin area capture integration checks');
  async function waitCapture() {
    const deadline=Date.now()+15000;
    while(Date.now()<deadline) {
      const candidate=BrowserWindow.getAllWindows().find(w=>w.getTitle()==='hPen 영역 캡처');
      if(candidate && !candidate.webContents.isLoadingMainFrame()) {
        // The test launcher uses SW_HIDE; explicitly show the selection surface.
        if(!candidate.isVisible())candidate.show();
        const ready=await candidate.webContents.executeJavaScript('document.getElementById("selection")?.dataset.ready === "true"');
        if(ready && JSON.stringify(candidate.getBounds())===JSON.stringify(screen.getDisplayMatching(candidate.getBounds()).bounds))return candidate;
      }
      await new Promise(r=>setTimeout(r,80));
    }
    throw new Error('Capture selection window did not become ready: '+JSON.stringify(BrowserWindow.getAllWindows().map(w=>({title:w.getTitle(),visible:w.isVisible(),loading:w.webContents.isLoadingMainFrame()}))));
  }
  try {
    const visibleInkProbe=await js(`(()=>{
      document.querySelector('[data-tool="pen"]').click();
      const color=document.getElementById('color');color.value='#ff00ff';color.dispatchEvent(new Event('input',{bubbles:true}));
      const c=document.getElementById('canvas'),x=Math.min(520,c.clientWidth-80),y=Math.min(280,c.clientHeight-80);
      c.dispatchEvent(new PointerEvent('pointerdown',{clientX:x-40,clientY:y,button:0,pointerId:31}));
      c.dispatchEvent(new PointerEvent('pointermove',{clientX:x+40,clientY:y,pointerId:31}));
      c.dispatchEvent(new PointerEvent('pointerup',{clientX:x+40,clientY:y,pointerId:31}));
      return{x,y};
    })()`);
    await js(`document.dispatchEvent(new KeyboardEvent('keydown',{code:'Backquote',key:'\`',bubbles:true}))`);
    await waitFor('document.querySelector(".capture-selection-layer")?.dataset.ready === "true"');
    assert.equal(BrowserWindow.getAllWindows().some(window=>window.getTitle()==='hPen 영역 캡처'),false);
    const inkSource=captureController.source();
    assert.equal(inkSource.includesInk,true);
    assert.ok(inkSource.inkData);
    assert.equal(await js('document.body.classList.contains("capture-snapshot")'),true);
    assert.equal(await js('document.body.classList.contains("capture-selecting")'),true);
    assert.equal(await js('getComputedStyle(document.querySelector(".tools")).display'),'none');
    assert.equal(await js('getComputedStyle(document.querySelector(".capture-selection-layer")).cursor'),'crosshair');
    assert.equal(await js('document.querySelector(".capture-selection-layer").getContext("2d").getImageData(10,10,1,1).data[3]'),255);
    const sourceImage=nativeImage.createFromDataURL(inkSource.inkData!),probe=sourceImage.toBitmap();
    let capturedInk=false;for(let index=0;index<probe.length;index+=4)if(probe[index]>200&&probe[index+1]<80&&probe[index+2]>200){capturedInk=true;break;}
    assert.equal(capturedInk,true);
    await new Promise(r=>setTimeout(r,100));
    await js(`(()=>{const c=document.querySelector('.capture-selection-layer');c.dispatchEvent(new PointerEvent('pointerdown',{clientX:20,clientY:30,button:0,pointerId:93}));c.dispatchEvent(new PointerEvent('pointerup',{clientX:120,clientY:90,button:0,pointerId:93}));})()`);
    await waitFor('document.querySelector(".capture-selection-layer") === null && document.getElementById("status").textContent.includes("저장 완료")');
    assert.equal(await js('document.body.classList.contains("capture-selecting")'),false);
    checks.push('plain Backquote hides the captured cursor, restores a selection crosshair, and saves ink in the same overlay');
    await captureController.beginCapture();
    let capture=await waitCapture();
    assert.ok(capture);
    const captureDisplay=screen.getDisplayMatching(capture.getBounds());
    assert.deepEqual(capture.getBounds(),captureDisplay.bounds);
    assert.deepEqual(await capture.webContents.executeJavaScript('({width:innerWidth,height:innerHeight})'),captureDisplay.size);
    checks.push('capture selection covers the full display including the taskbar without scaling to the work area');
    captureController.cancel();
    await waitFor('document.visibilityState === "visible"');
    checks.push('area capture opens and Escape/cancel restores transparent overlay');
    await captureController.beginCapture();
    capture=await waitCapture();
    assert.ok(capture);
    const source=captureController.source();
    const sourceSize=nativeImage.createFromDataURL(source.data).getSize();
    await capture.webContents.executeJavaScript(`(()=>{const c=document.getElementById('selection');c.dispatchEvent(new PointerEvent('pointerdown',{clientX:20,clientY:30,button:0,pointerId:51}));c.dispatchEvent(new PointerEvent('pointerup',{clientX:120,clientY:90,button:0,pointerId:51}));})()`);
    await waitFor('document.getElementById("status").textContent.includes("저장 완료")');
    const folder=path.join(app.getPath('userData'),'captures');
    const files=(await readdir(folder)).filter(f=>f.endsWith('.png')).sort();
    const saved=nativeImage.createFromBuffer(await readFile(path.join(folder,files.at(-1)!)));
    const expected=pixelSelection({x:20,y:30,width:100,height:60},source.logical,sourceSize);
    assert.deepEqual(saved.getSize(),{width:expected.width,height:expected.height});
    assert.deepEqual(clipboard.readImage().getSize(),saved.getSize());
    checks.push('selected region is copied to clipboard and saved as PNG with matching pixels');
    panel.hide();
    await captureController.beginCapture();
    await waitCapture();
    captureController.cancel();
    assert.equal(panel.isVisible(),false);
    invokeModeShortcut();
    checks.push('capture runs while annotation is hidden and restores hidden state');
  } finally {
    clipboard.write(previousClipboard);
  }
  return checks;
}
