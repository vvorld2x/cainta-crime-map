/* Vector (SVG) charts for the PDF report. They return markup strings and need no libraries,
   so they stay sharp when printed. */
import {esc} from './util.js';

const INK='#0F1923',MUTE='#5A7A90',GRID='#E2E9F0',BLUE='#1A5CFF',RED='#E8323A';

function niceScale(max){
  if(max<=0)return {top:4,step:1};
  const raw=max/4;
  const mag=Math.pow(10,Math.floor(Math.log10(raw)));
  let step=[1,2,5,10].map(m=>m*mag).find(s=>s>=raw);
  step=Math.max(1,step);
  return {top:Math.ceil(max/step)*step,step};
}

function open(w,h,label){
  return '<svg class="rc" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+w+' '+h+'" width="'+w+'" height="'+h+'" role="img" aria-label="'+esc(label||'chart')+'">';
}

function trunc(s,n){
  s=String(s);
  return s.length>n?s.slice(0,n-1)+'…':s;
}

/* vertical bars, optional line overlay (e.g. moving average) */
export function barSVG({w,h,labels,values,colors,line,yTitle,xTitle,every,showValues,label}){
  const m={l:yTitle?60:46,r:14,t:16,b:xTitle?58:40};
  const pw=w-m.l-m.r,ph=h-m.t-m.b;
  const n=Math.max(1,values.length);
  const maxV=Math.max(1,...values,...(line||[0]));
  const {top,step}=niceScale(maxV);
  const Y=v=>m.t+ph-(v/top)*ph;
  const bw=pw/n,bar=Math.max(2,Math.min(46,bw*0.68));
  let s=open(w,h,label);
  for(let v=0;v<=top;v+=step){
    s+='<line x1="'+m.l+'" x2="'+(w-m.r)+'" y1="'+Y(v)+'" y2="'+Y(v)+'" stroke="'+GRID+'"/>';
    s+='<text x="'+(m.l-8)+'" y="'+(Y(v)+4)+'" text-anchor="end" font-size="12" fill="'+MUTE+'">'+v+'</text>';
  }
  values.forEach((v,i)=>{
    const x=m.l+bw*i+(bw-bar)/2;
    const bh=Math.max(0,(v/top)*ph);
    s+='<rect x="'+x.toFixed(1)+'" y="'+(m.t+ph-bh).toFixed(1)+'" width="'+bar.toFixed(1)+'" height="'+bh.toFixed(1)+'" rx="2" fill="'+((colors&&colors[i])||BLUE)+'"/>';
    if(showValues&&v>0)s+='<text x="'+(x+bar/2).toFixed(1)+'" y="'+(m.t+ph-bh-5).toFixed(1)+'" text-anchor="middle" font-size="11" font-weight="600" fill="'+INK+'">'+v+'</text>';
  });
  const ev=every||Math.max(1,Math.ceil(n/Math.max(1,Math.floor(pw/62))));
  labels.forEach((l,i)=>{
    if(i%ev!==0)return;
    s+='<text x="'+(m.l+bw*i+bw/2).toFixed(1)+'" y="'+(m.t+ph+18)+'" text-anchor="middle" font-size="12" fill="'+MUTE+'">'+esc(l)+'</text>';
  });
  if(line&&line.length>1){
    const pts=line.map((v,i)=>(m.l+bw*i+bw/2).toFixed(1)+','+Y(v).toFixed(1)).join(' ');
    s+='<polyline points="'+pts+'" fill="none" stroke="#D97706" stroke-width="2.5" stroke-linejoin="round"/>';
  }
  if(yTitle)s+='<text transform="translate(14,'+(m.t+ph/2)+') rotate(-90)" text-anchor="middle" font-size="12" fill="'+MUTE+'">'+esc(yTitle)+'</text>';
  if(xTitle)s+='<text x="'+(m.l+pw/2)+'" y="'+(h-10)+'" text-anchor="middle" font-size="12" fill="'+MUTE+'">'+esc(xTitle)+'</text>';
  return s+'</svg>';
}

/* line chart: optional per-point colours (also used for the segment leaving each point),
   a highlighted point, and a dashed second line (e.g. moving average) */
export function lineSVG({w,h,labels,values,colors,highlight,line,yTitle,xTitle,every,showValues,label}){
  const m={l:yTitle?60:46,r:20,t:18,b:xTitle?58:40};
  const pw=w-m.l-m.r,ph=h-m.t-m.b;
  const n=Math.max(1,values.length);
  const maxV=Math.max(1,...values,...(line||[0]));
  const {top,step}=niceScale(maxV);
  const Y=v=>m.t+ph-(v/top)*ph;
  const bw=pw/n;
  const X=i=>m.l+bw*i+bw/2;
  const col=i=>(colors&&colors[i])||BLUE;
  let s=open(w,h,label);
  for(let v=0;v<=top;v+=step){
    s+='<line x1="'+m.l+'" x2="'+(w-m.r)+'" y1="'+Y(v)+'" y2="'+Y(v)+'" stroke="'+GRID+'"/>';
    s+='<text x="'+(m.l-8)+'" y="'+(Y(v)+4)+'" text-anchor="end" font-size="12" fill="'+MUTE+'">'+v+'</text>';
  }
  if(values.length>1){
    const pts=values.map((v,i)=>X(i).toFixed(1)+','+Y(v).toFixed(1));
    s+='<polygon points="'+X(0).toFixed(1)+','+Y(0)+' '+pts.join(' ')+' '+X(values.length-1).toFixed(1)+','+Y(0)+'" fill="rgba(26,92,255,.09)"/>';
    for(let i=0;i<values.length-1;i++){
      s+='<line x1="'+X(i).toFixed(1)+'" y1="'+Y(values[i]).toFixed(1)+'" x2="'+X(i+1).toFixed(1)+'" y2="'+Y(values[i+1]).toFixed(1)+'" stroke="'+col(i)+'" stroke-width="2.8" stroke-linecap="round"/>';
    }
  }
  if(line&&line.length>1){
    s+='<polyline points="'+line.map((v,i)=>X(i).toFixed(1)+','+Y(v).toFixed(1)).join(' ')+'" fill="none" stroke="#D97706" stroke-width="2.4" stroke-dasharray="7 5" stroke-linejoin="round"/>';
  }
  const dot=values.length>40?2.5:4.5;
  values.forEach((v,i)=>{
    const hi=highlight===i;
    s+='<circle cx="'+X(i).toFixed(1)+'" cy="'+Y(v).toFixed(1)+'" r="'+(hi?dot+2.5:dot)+'" fill="'+(hi?RED:col(i))+'" stroke="#fff" stroke-width="1.2"/>';
    if(showValues&&v>0)s+='<text x="'+X(i).toFixed(1)+'" y="'+(Y(v)-(hi?15:11)).toFixed(1)+'" text-anchor="middle" font-size="11" font-weight="600" fill="'+INK+'">'+v+'</text>';
  });
  const ev=every||Math.max(1,Math.ceil(n/Math.max(1,Math.floor(pw/62))));
  labels.forEach((l,i)=>{
    if(i%ev!==0)return;
    s+='<text x="'+X(i).toFixed(1)+'" y="'+(m.t+ph+18)+'" text-anchor="middle" font-size="12" fill="'+MUTE+'">'+esc(l)+'</text>';
  });
  if(yTitle)s+='<text transform="translate(14,'+(m.t+ph/2)+') rotate(-90)" text-anchor="middle" font-size="12" fill="'+MUTE+'">'+esc(yTitle)+'</text>';
  if(xTitle)s+='<text x="'+(m.l+pw/2)+'" y="'+(h-10)+'" text-anchor="middle" font-size="12" fill="'+MUTE+'">'+esc(xTitle)+'</text>';
  return s+'</svg>';
}

/* horizontal bars with value labels */
export function hbarSVG({w,h,labels,values,colors,label}){
  const m={l:176,r:46,t:8,b:8};
  const n=Math.max(1,values.length);
  const rowH=Math.min(52,(h-m.t-m.b)/n);
  const bh=rowH*0.62;
  const maxV=Math.max(1,...values);
  const pw=w-m.l-m.r;
  let s=open(w,h,label);
  values.forEach((v,i)=>{
    const y=m.t+rowH*i+(rowH-bh)/2;
    const bw=Math.max(v>0?3:0,(v/maxV)*pw);
    s+='<text x="'+(m.l-10)+'" y="'+(y+bh/2+5)+'" text-anchor="end" font-size="14" fill="'+INK+'">'+esc(trunc(labels[i],24))+'</text>';
    s+='<rect x="'+m.l+'" y="'+y.toFixed(1)+'" width="'+bw.toFixed(1)+'" height="'+bh.toFixed(1)+'" rx="3" fill="'+((colors&&colors[i])||BLUE)+'"/>';
    s+='<text x="'+(m.l+bw+8).toFixed(1)+'" y="'+(y+bh/2+5)+'" font-size="14" font-weight="700" fill="'+INK+'">'+v+'</text>';
  });
  return s+'</svg>';
}

/* doughnut with centre text */
export function donutSVG({size,items,centerBig,centerSmall,label}){
  const total=items.reduce((a,b)=>a+b.value,0);
  const r=size*0.36,sw=size*0.17,C=2*Math.PI*r,cx=size/2,cy=size/2;
  let s=open(size,size,label);
  s+='<circle cx="'+cx+'" cy="'+cy+'" r="'+r+'" fill="none" stroke="'+GRID+'" stroke-width="'+sw+'"/>';
  let acc=0;
  if(total>0)items.forEach(it=>{
    if(it.value<=0)return;
    const len=(it.value/total)*C;
    s+='<circle cx="'+cx+'" cy="'+cy+'" r="'+r+'" fill="none" stroke="'+it.color+'" stroke-width="'+sw+'" stroke-dasharray="'+Math.max(0,len-1.5).toFixed(2)+' '+(C-Math.max(0,len-1.5)).toFixed(2)+'" stroke-dashoffset="'+(-acc).toFixed(2)+'" transform="rotate(-90 '+cx+' '+cy+')"/>';
    acc+=len;
  });
  s+='<text x="'+cx+'" y="'+(cy+4)+'" text-anchor="middle" font-size="'+Math.round(size*0.15)+'" font-weight="700" fill="'+INK+'">'+esc(centerBig)+'</text>';
  s+='<text x="'+cx+'" y="'+(cy+size*0.09+6)+'" text-anchor="middle" font-size="'+Math.round(size*0.047)+'" fill="'+MUTE+'">'+esc(centerSmall)+'</text>';
  return s+'</svg>';
}

/* weekday x hour heatmap */
export function heatSVG({w,h,grid,days,hourLabel,label}){
  const m={l:44,r:10,t:22,b:30};
  const cw=(w-m.l-m.r)/24,ch=(h-m.t-m.b)/7;
  const max=Math.max(1,...grid.map(r=>Math.max(...r)));
  let s=open(w,h,label);
  for(let hr=0;hr<24;hr++){
    if(hr%3===0)s+='<text x="'+(m.l+cw*hr+cw/2).toFixed(1)+'" y="'+(m.t-7)+'" text-anchor="middle" font-size="10.5" fill="'+MUTE+'">'+esc(hourLabel(hr))+'</text>';
  }
  grid.forEach((row,d)=>{
    s+='<text x="'+(m.l-8)+'" y="'+(m.t+ch*d+ch/2+4)+'" text-anchor="end" font-size="12" fill="'+MUTE+'">'+esc(days[d])+'</text>';
    row.forEach((n,hr)=>{
      const fill=n===0?'#EBF0F5':'rgba(232,50,58,'+(0.2+0.8*n/max).toFixed(2)+')';
      s+='<rect x="'+(m.l+cw*hr+1).toFixed(1)+'" y="'+(m.t+ch*d+1).toFixed(1)+'" width="'+(cw-2).toFixed(1)+'" height="'+(ch-2).toFixed(1)+'" rx="2" fill="'+fill+'"/>';
      if(n>0&&cw>=20)s+='<text x="'+(m.l+cw*hr+cw/2).toFixed(1)+'" y="'+(m.t+ch*d+ch/2+3.5).toFixed(1)+'" text-anchor="middle" font-size="9.5" fill="'+(n/max>0.55?'#fff':INK)+'">'+n+'</text>';
    });
  });
  const ly=h-14;
  s+='<text x="'+m.l+'" y="'+(ly+4)+'" font-size="11" fill="'+MUTE+'">0</text>';
  s+='<defs><linearGradient id="hg" x1="0" x2="1"><stop offset="0" stop-color="rgba(232,50,58,.2)"/><stop offset="1" stop-color="rgba(232,50,58,1)"/></linearGradient></defs>';
  s+='<rect x="'+(m.l+14)+'" y="'+(ly-4)+'" width="120" height="9" rx="4" fill="url(#hg)"/>';
  s+='<text x="'+(m.l+142)+'" y="'+(ly+4)+'" font-size="11" fill="'+MUTE+'">'+max+' incidents</text>';
  return s+'</svg>';
}

/* plan-view map: points and clusters are in metres; labels are place names */
export function mapSVG({w,h,points,clusters,labels,label}){
  const xs=[],ys=[];
  points.forEach(p=>{xs.push(p.x);ys.push(p.y);});
  labels.forEach(p=>{xs.push(p.x);ys.push(p.y);});
  clusters.forEach(c=>{xs.push(c.x-c.r,c.x+c.r);ys.push(c.y-c.r,c.y+c.r);});
  let x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys);
  if(!Number.isFinite(x0)){x0=-500;x1=500;y0=-500;y1=500;}
  const padM=Math.max(150,Math.max(x1-x0,y1-y0)*0.1);
  x0-=padM;x1+=padM;y0-=padM;y1+=padM;
  const pad=10;
  const scale=Math.min((w-2*pad)/(x1-x0),(h-2*pad)/(y1-y0));
  const ox=(w-(x1-x0)*scale)/2,oy=(h-(y1-y0)*scale)/2;
  const X=x=>ox+(x-x0)*scale,Y=y=>h-oy-(y-y0)*scale;
  const span=Math.max(x1-x0,y1-y0);
  const gstep=span>4000?1000:span>1800?500:250;
  let s=open(w,h,label);
  s+='<rect x="0.5" y="0.5" width="'+(w-1)+'" height="'+(h-1)+'" rx="8" fill="#F5F7FA" stroke="#C8D5E0"/>';
  for(let gx=Math.ceil(x0/gstep)*gstep;gx<=x1;gx+=gstep)s+='<line x1="'+X(gx).toFixed(1)+'" x2="'+X(gx).toFixed(1)+'" y1="'+Y(y0).toFixed(1)+'" y2="'+Y(y1).toFixed(1)+'" stroke="#E2E9F0"/>';
  for(let gy=Math.ceil(y0/gstep)*gstep;gy<=y1;gy+=gstep)s+='<line x1="'+X(x0).toFixed(1)+'" x2="'+X(x1).toFixed(1)+'" y1="'+Y(gy).toFixed(1)+'" y2="'+Y(gy).toFixed(1)+'" stroke="#E2E9F0"/>';
  clusters.forEach(c=>{
    const col=c.hot?RED:'#9AA8B8';
    s+='<circle cx="'+X(c.x).toFixed(1)+'" cy="'+Y(c.y).toFixed(1)+'" r="'+(c.r*scale).toFixed(1)+'" fill="'+(c.hot?'rgba(232,50,58,.09)':'rgba(154,168,184,.08)')+'" stroke="'+col+'" stroke-width="'+(c.hot?2:1)+'" stroke-dasharray="6 5"/>';
  });
  points.forEach(p=>{
    s+='<circle cx="'+X(p.x).toFixed(1)+'" cy="'+Y(p.y).toFixed(1)+'" r="4" fill="'+p.color+'" fill-opacity=".78" stroke="#fff" stroke-width=".8"/>';
  });
  labels.forEach(p=>{
    s+='<circle cx="'+X(p.x).toFixed(1)+'" cy="'+Y(p.y).toFixed(1)+'" r="3" fill="#5A7A90"/>';
    s+='<text x="'+(X(p.x)+7).toFixed(1)+'" y="'+(Y(p.y)-6).toFixed(1)+'" font-size="12" font-weight="600" fill="#2E4057" stroke="#F5F7FA" stroke-width="3" paint-order="stroke">'+esc(p.text)+'</text>';
  });
  clusters.forEach(c=>{
    if(!c.hot||!c.rank)return;
    const cx=X(c.x),cy=Y(c.y)-c.r*scale;
    s+='<circle cx="'+cx.toFixed(1)+'" cy="'+cy.toFixed(1)+'" r="11" fill="'+RED+'"/><text x="'+cx.toFixed(1)+'" y="'+(cy+4.5).toFixed(1)+'" text-anchor="middle" font-size="12.5" font-weight="700" fill="#fff">'+c.rank+'</text>';
  });
  const bar=gstep>=1000?1000:gstep>=500?500:250;
  const bx=16,by=h-18;
  s+='<line x1="'+bx+'" x2="'+(bx+bar*scale).toFixed(1)+'" y1="'+by+'" y2="'+by+'" stroke="'+INK+'" stroke-width="2"/>';
  s+='<text x="'+bx+'" y="'+(by-6)+'" font-size="11" fill="'+INK+'">'+(bar>=1000?(bar/1000)+' km':bar+' m')+'</text>';
  return s+'</svg>';
}
