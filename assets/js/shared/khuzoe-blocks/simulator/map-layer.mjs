import { COLS, ROWS, FEET, inArea, distanceFeet, areaOrigin } from './geometry.mjs';

const center = p => [p.x + .5,p.y + .5];
const mark = (el,key,props) => {
  const part = document.createElementNS('http://www.w3.org/2000/svg',key);
  for (const [k,v] of Object.entries(props)) part.setAttribute(k,String(v));
  el.append(part);
};
const coord = (x,y) => x + ',' + y;
const box = (el,x,y,width,height,cls) => mark(el,'rect',{x,y,width,height,class:cls});
const circle = (el,cx,cy,r,cls) => mark(el,'circle',{cx,cy,r,class:cls});
const path = (el,d,cls) => mark(el,'path',{d,class:cls});

function template(el,board,origin) {
  const [x,y] = center(areaOrigin(board));
  const [ox,oy] = center(origin);
  const size = board.size / FEET;
  if (board.shape === 'circle') circle(el,x,y,size,'boundary');
  else if (board.shape === 'square') box(el,x-size/2,y-size/2,size,size,'boundary');
  else {
    const theta = Math.atan2(y-oy,x-ox);
    const end = a => coord(ox + size*Math.cos(a),oy + size*Math.sin(a));
    if (x !== ox || y !== oy) {
      if (board.shape === 'cone') path(el,'M'+coord(ox,oy)+'L'+end(theta-Math.PI/4)+'A'+size+','+size+
        ' 0 0 1 '+end(theta+Math.PI/4)+'Z','boundary');
      else mark(el,'rect',{x:ox,y:oy-.5,width:size,height:1,class:'boundary',
        transform:'rotate('+ (theta*180/Math.PI) +' '+ox+' '+oy+')'});
      path(el,'M'+coord(ox,oy)+'L'+end(theta),'direction');
    }
  }
  circle(el,x,y,.285,'reticle');
  path(el,'M'+coord(x-.45,y)+'h.9M'+coord(x,y-.45)+'v.9','reticle');
}

export function paintLayer(el,board,targets,range,cursor) {
  const actor = board.tokens.find(t => t.id === board.actor);
  const [ox,oy] = center(actor);
  el.replaceChildren();
  if (range != null) {
    const r = Math.floor(range/FEET);
    box(el,actor.x-r,actor.y-r,2*r+1,2*r+1,'reach');
  }
  if (board.shape === 'manual') {
    for (const target of targets) {
      const cls = range != null && distanceFeet(actor,target)>range ? 'out' : 'in';
      path(el,'M'+coord(ox,oy)+'L'+center(target).join(','),'tether '+cls);
    }
  } else {
    let area = '';
    for (let x=0;x<COLS;x++) for (let y=0;y<ROWS;y++)
      if (inArea({x,y},board)) area += 'M'+coord(x,y)+'h1v1h-1Z';
    path(el,area,'affected-cells');
    template(el,board,actor);
  }
  if (cursor) box(el,cursor.x,cursor.y,1,1,'cursor');
}
