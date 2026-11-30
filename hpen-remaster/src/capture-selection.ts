import type { Selection } from './capture-geometry';

export function drawCaptureSelection(ctx:CanvasRenderingContext2D,width:number,height:number,scale:number,selection:Selection|null) {
  ctx.save();
  ctx.scale(scale,scale);
  ctx.beginPath();ctx.rect(0,0,width,height);
  if(selection)ctx.rect(selection.x,selection.y,selection.width,selection.height);
  ctx.fillStyle='rgba(0,0,0,0.58)';ctx.fill('evenodd');
  if(selection && selection.width>0 && selection.height>0) {
    const {x,y,width:w,height:h}=selection;
    for(const [color,lineWidth] of [['#101820',6],['#ffffff',4],['#00b7ff',2]] as const) {
      ctx.strokeStyle=color;ctx.lineWidth=lineWidth;ctx.strokeRect(x,y,w,h);
    }
  }
  ctx.restore();
}
