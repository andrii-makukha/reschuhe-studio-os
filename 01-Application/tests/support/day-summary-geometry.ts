import {expect,type Locator} from '@playwright/test';
import sharp from 'sharp';

/** Check the painted circle, independently of the SVG arc transforms and legend numbers. */
export async function verifyDialGeometry(board:Locator,reworkPairs:number,readyPairs:number){
  const panel=board.locator('.day-production');
  await panel.scrollIntoViewIfNeeded();
  const geometry=await panel.evaluate(block=>{
    const bounds=block.getBoundingClientRect();
    const rail=block.querySelector<SVGCircleElement>('.day-dial-rail')!.getBoundingClientRect();
    const swatches=[...block.querySelectorAll('.day-legend i')].map(el=>{
      const r=el.getBoundingClientRect();
      return {left:r.left-bounds.left-2,right:r.right-bounds.left+2,top:r.top-bounds.top-2,bottom:r.bottom-bounds.top+2};
    });
    const color=(stage:string)=>{
      const dot=block.querySelector('.day-legend [data-stage="'+stage+'"] i')!;
      return getComputedStyle(dot).backgroundColor.match(/\d+(?:\.\d+)?/g)!.slice(0,3).map(Number);
    };
    return {
      x:rail.left-bounds.left+rail.width/2,y:rail.top-bounds.top+rail.height/2,
      radius:rail.width/2,rework:color('rework'),ready:color('ready'),swatches
    };
  });
  const image=await panel.screenshot({animations:'disabled',scale:'css'});
  const {data,info}=await sharp(image).removeAlpha().raw().toBuffer({resolveWithObject:true});
  const {x:cx,y:cy,radius}=geometry;
  expect(radius).toBeGreaterThan(20);
  function hasColor(x:number,y:number,rgb:number[]){
    const offset=(y*info.width+x)*info.channels;
    return rgb.every((c,i)=>Math.abs(data[offset+i]!-c)<=6);
  }
  // A sample at the centre of each pair's angular slice avoids antialiasing on segment ends.
  const total=reworkPairs+readyPairs,observed:string[]=[];
  for(let pair=0;pair<total;pair++){
    const angle=(pair+.5)*2*Math.PI/total-Math.PI/2;
    const x=Math.round(cx+Math.cos(angle)*radius),y=Math.round(cy+Math.sin(angle)*radius);
    observed.push(hasColor(x,y,geometry.rework)?'rework':hasColor(x,y,geometry.ready)?'ready':'off-track');
  }
  expect(observed,'actual painted sectors clockwise from 12 o’clock').toEqual([
    ...Array<string>(reworkPairs).fill('rework'),...Array<string>(readyPairs).fill('ready')
  ]);
  let outside=0;
  for(let y=0;y<info.height;y++)for(let x=0;x<info.width;x++){
    const distance=Math.hypot(x-cx,y-cy);
    if(Math.abs(distance-radius)<=radius*.13+2)continue;
    if(geometry.swatches.some(s=>s.left<=x && x<=s.right && s.top<=y && y<=s.bottom))continue;
    if(hasColor(x,y,geometry.ready)||hasColor(x,y,geometry.rework))outside++;
  }
  expect(outside,'stage-colored ink outside the ring and its legend dots').toBeLessThanOrEqual(12);
  return {rework:reworkPairs,ready:readyPairs,sampledPositions:observed.length,outsidePixels:outside};
}
