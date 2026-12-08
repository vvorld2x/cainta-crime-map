import {BARANGAYS,BRGY_COORDS,CRIME_TYPES,CLOSED_STATUSES,MONTHS} from './constants.js';
import {state} from './state.js';
import {esc,$,showToast} from './util.js';
import {prepare,fitClusters,evalKMeans,evalRisk,evalForest,hour12} from './ml.js';
import {logAction} from './audit.js';
import {lineSVG,hbarSVG,donutSVG,heatSVG,mapSVG} from './report-charts.js';

const DAY=86400000;
const DOW=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
const DOWF=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
const PERIODS=[
  {key:'dawn',label:'Dawn',range:'2 to 6 AM',color:'#6366F1'},
  {key:'morning',label:'Morning',range:'6 AM to 12 PM',color:'#1A5CFF'},
  {key:'afternoon',label:'Afternoon',range:'12 to 6 PM',color:'#D97706'},
  {key:'evening',label:'Evening',range:'6 to 9 PM',color:'#F97316'},
  {key:'night',label:'Night',range:'9 PM to 2 AM',color:'#E8323A'}
];
const SECTIONS=[
  ['summary','Summary'],['trend','Trend over time'],['types','Crime types'],['barangays','Barangays'],
  ['time','Time of day'],['hotspots','Hotspot map'],['focus','Focus areas and models'],['list','Incident list (appendix)']
];
const PRESETS=[['all','All data'],['30d','Last 30 days'],['3m','Last 3 months'],['6m','Last 6 months'],['12m','Last 12 months'],['ytd','This year'],['custom','Custom dates']];
const LIST_PER_SLIDE=13;
const LIST_MAX=520;
const MIN_HOTSPOT_POINTS=12;
const LAT0=14.5785,LNG0=121.1194;

const opt={preset:'all',from:'',to:'',types:new Set(),brgys:new Set(),sections:new Set(),by:''};
let built=false;

/* ------------------------------------ helpers ------------------------------------ */

const periodOf=h=>h>=21||h<2?'night':h>=18?'evening':h>=12?'afternoon':h>=6?'morning':'dawn';
const periodInfo=k=>PERIODS.find(p=>p.key===k);
function toMs(s){
  const m=/^(\d{4})-(\d{2})-(\d{2})/.exec(String(s));
  return m?Date.UTC(+m[1],+m[2]-1,+m[3]):NaN;
}
function fmtDate(ms){
  const d=new Date(ms);
  return MONTHS[d.getUTCMonth()]+' '+d.getUTCDate()+', '+d.getUTCFullYear();
}
function hourOf(c){
  const h=parseInt(String(c.time).split(':')[0],10);
  return h>=0&&h<24?h:NaN;
}
function pct(v){
  const n=Math.round(v*100);
  return v>0&&n===0?'<1%':n+'%';
}
function plural(n,w){return n+' '+w+(n===1?'':'s');}
function todayMs(){
  const d=new Date();
  return Date.UTC(d.getFullYear(),d.getMonth(),d.getDate());
}
function xy(lat,lng){
  return {x:(lng-LNG0)*111320*Math.cos(LAT0*Math.PI/180),y:(lat-LAT0)*110574};
}
function topOf(counts){
  const e=Object.entries(counts).sort((a,b)=>b[1]-a[1])[0];
  return e?{name:e[0],n:e[1]}:null;
}
function typeColor(name){
  const c=CRIME_TYPES.find(t=>t.name===name);
  return c?c.color:'#888888';
}

/* ------------------------------ selecting the data ------------------------------ */

function resolveRange(){
  const t=todayMs();
  const p=opt.preset;
  const dates=state.crimeData.map(c=>toMs(c.date)).filter(Number.isFinite);
  if(p==='custom'){
    const f=toMs(opt.from),e=toMs(opt.to);
    return {from:Number.isFinite(f)?f:-Infinity,to:Number.isFinite(e)?e:Infinity,bad:Number.isFinite(f)&&Number.isFinite(e)&&f>e,open:true};
  }
  if(p==='all'){
    return dates.length?{from:Math.min(...dates),to:Math.max(...dates),open:true}:{from:t,to:t,open:true};
  }
  const days={'30d':30,'3m':91,'6m':182,'12m':365}[p];
  if(days)return {from:t-(days-1)*DAY,to:t};
  const y=new Date(t).getUTCFullYear();
  return {from:Date.UTC(y,0,1),to:t};
}

function matches(c){
  return opt.types.has(c.type)&&opt.brgys.has(c.barangay);
}

function selectRows(){
  const r=resolveRange();
  if(r.bad)return {range:r,rows:[],prev:null};
  const rows=state.crimeData.filter(c=>{
    if(!matches(c))return false;
    const ms=toMs(c.date);
    return Number.isFinite(ms)&&ms>=r.from&&ms<=r.to;
  });
  rows.sort((a,b)=>String(a.date+a.time).localeCompare(String(b.date+b.time)));
  let prev=null;
  if(!r.open&&Number.isFinite(r.from)&&Number.isFinite(r.to)){
    const len=r.to-r.from+DAY;
    const pf=r.from-len,pt=r.from-1;
    prev={len:Math.round(len/DAY),n:state.crimeData.filter(c=>{
      if(!matches(c))return false;
      const ms=toMs(c.date);
      return Number.isFinite(ms)&&ms>=pf&&ms<=pt;
    }).length};
  }
  const ms=rows.map(c=>toMs(c.date));
  const fixed=!r.open;
  r.lo=fixed||Number.isFinite(r.from)?r.from:(ms.length?Math.min(...ms):todayMs());
  r.hi=fixed||Number.isFinite(r.to)?r.to:(ms.length?Math.max(...ms):todayMs());
  return {range:r,rows,prev};
}

function periodLabel(range){
  if(!Number.isFinite(range.lo)||!Number.isFinite(range.hi))return 'No data';
  return fmtDate(range.lo)+' to '+fmtDate(range.hi);
}

function filterText(){
  const t=opt.types.size===CRIME_TYPES.length?'All crime types':opt.types.size===1?[...opt.types][0]:opt.types.size+' crime types';
  const b=opt.brgys.size===BARANGAYS.length?'All barangays':opt.brgys.size===1?[...opt.brgys][0]:opt.brgys.size+' barangays';
  return t+' / '+b;
}

function listText(set,all,noun){
  if(set.size===all.length)return 'All '+noun;
  const a=all.filter(x=>set.has(x));
  return a.length>4?a.slice(0,4).join(', ')+' +'+(a.length-4)+' more':a.join(', ');
}

/* ----------------------------------- statistics ----------------------------------- */

function computeStats(rows,range,prev){
  const total=rows.length;
  const closed=rows.filter(c=>CLOSED_STATUSES.includes(c.status)).length;
  const hours=new Array(24).fill(0);
  const dows=new Array(7).fill(0);
  const grid=DOW.map(()=>new Array(24).fill(0));
  const typeN={},brgyN={};
  let timed=0;
  rows.forEach(c=>{
    typeN[c.type]=(typeN[c.type]||0)+1;
    brgyN[c.barangay]=(brgyN[c.barangay]||0)+1;
    const ms=toMs(c.date),h=hourOf(c);
    let d=NaN;
    if(Number.isFinite(ms)){d=(new Date(ms).getUTCDay()+6)%7;dows[d]++;}
    if(Number.isFinite(h)){
      hours[h]++;timed++;
      if(Number.isFinite(d))grid[d][h]++;
    }
  });
  const periods={dawn:0,morning:0,afternoon:0,evening:0,night:0};
  hours.forEach((n,h)=>{periods[periodOf(h)]+=n;});
  const days=Math.max(1,Math.round((range.hi-range.lo)/DAY)+1);
  const byType=CRIME_TYPES.map(ct=>{
    const list=rows.filter(c=>c.type===ct.name);
    return {name:ct.name,color:ct.color,n:list.length,closed:list.filter(c=>CLOSED_STATUSES.includes(c.status)).length};
  }).filter(t=>t.n>0).sort((a,b)=>b.n-a.n);
  const byBrgy=BARANGAYS.filter(b=>brgyN[b]>0).map(b=>{
    const list=rows.filter(c=>c.barangay===b);
    const tc={};
    list.forEach(c=>{tc[c.type]=(tc[c.type]||0)+1;});
    const per={dawn:0,morning:0,afternoon:0,evening:0,night:0};
    let t=0;
    list.forEach(c=>{const h=hourOf(c);if(Number.isFinite(h)){per[periodOf(h)]++;t++;}});
    const pk=t?Object.entries(per).sort((a,c)=>c[1]-a[1])[0][0]:null;
    return {name:b,n:list.length,top:topOf(tc),peak:pk?periodInfo(pk):null,closed:list.filter(c=>CLOSED_STATUSES.includes(c.status)).length,rows:list};
  }).sort((a,b)=>b.n-a.n);
  byBrgy.forEach((b,i)=>{
    b.risk=i<Math.ceil(byBrgy.length*0.3)?'High':i<Math.ceil(byBrgy.length*0.6)?'Medium':'Low';
  });
  return {total,closed,active:total-closed,hours,dows,grid,periods,timed,days,byType,byBrgy,prev,perWeek:total/days*7,range};
}

function trendBuckets(rows,range){
  const span=Math.round((range.hi-range.lo)/DAY)+1;
  const gran=span<=45?'day':span<=200?'week':'month';
  const start=ms=>{
    if(gran==='day')return ms;
    if(gran==='week')return ms-((new Date(ms).getUTCDay()+6)%7)*DAY;
    const d=new Date(ms);
    return Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),1);
  };
  const next=ms=>{
    if(gran==='day')return ms+DAY;
    if(gran==='week')return ms+7*DAY;
    const d=new Date(ms);
    return Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,1);
  };
  const map=new Map();
  rows.forEach(c=>{
    const k=start(toMs(c.date));
    map.set(k,(map.get(k)||0)+1);
  });
  const out=[];
  let cur=start(range.lo);
  const end=start(range.hi);
  let guard=0;
  while(cur<=end&&guard<2000){out.push({start:cur,n:map.get(cur)||0});cur=next(cur);guard++;}
  const label=(ms,full)=>{
    const d=new Date(ms);
    const mon=MONTHS[d.getUTCMonth()];
    if(gran==='month')return full?mon+' '+d.getUTCFullYear():mon+" '"+String(d.getUTCFullYear()).slice(2);
    return (full&&gran==='week'?'Week of ':'')+mon+' '+d.getUTCDate()+(full?', '+d.getUTCFullYear():'');
  };
  return {gran,out,label};
}

/* ------------------------------------ slides ------------------------------------ */

let ctx=null;

function slide(section,title,body){
  return '<section class="slide"><header class="sl-head"><div><div class="sl-sec">'+esc(section)+'</div><h2>'+esc(title)+'</h2></div>'
    +'<div class="sl-brand">Cainta Crime Map</div></header><div class="sl-body">'+body+'</div>'
    +'<footer class="sl-foot"><span>'+esc(ctx.foot)+'</span><span>Page {{P}} of {{N}}</span></footer></section>';
}

function kpi(value,label,sub,tone){
  return '<div class="kpi-t"><div class="kpi-v">'+esc(value)+'</div><div class="kpi-l">'+esc(label)+'</div>'
    +(sub?'<div class="kpi-s '+(tone||'')+'">'+sub+'</div>':'')+'</div>';
}

function coverSlide(){
  const s=ctx.s;
  const by=opt.by?'<div class="cv-row"><span>Prepared by</span><b>'+esc(opt.by)+'</b></div>':'';
  return '<section class="slide cover"><div class="cv-band"></div><div class="cv-main">'
    +'<div class="cv-kicker">Cainta, Rizal</div><h1>Crime Statistics Report</h1>'
    +'<div class="cv-period">'+esc(periodLabel(ctx.range))+'</div>'
    +'<div class="cv-meta">'
    +'<div class="cv-row"><span>Crime types</span><b>'+esc(listText(opt.types,CRIME_TYPES.map(c=>c.name),'crime types'))+'</b></div>'
    +'<div class="cv-row"><span>Barangays</span><b>'+esc(listText(opt.brgys,BARANGAYS,'barangays'))+'</b></div>'
    +'<div class="cv-row"><span>Incidents covered</span><b>'+s.total+'</b></div>'
    +by
    +'<div class="cv-row"><span>Generated</span><b>'+esc(new Date().toLocaleString('en-PH',{dateStyle:'long',timeStyle:'short'}))+'</b></div>'
    +'</div></div><div class="cv-note">No victim or suspect names are stored (Data Privacy Act of 2012).</div></section>';
}

function findings(){
  const s=ctx.s,out=[];
  const t=s.byType[0];
  if(t)out.push('<b>'+esc(t.name)+'</b> is the most common crime: '+plural(t.n,'incident')+' ('+pct(t.n/s.total)+').');
  const b=s.byBrgy[0];
  if(b&&s.byBrgy.length>1)out.push('<b>'+esc(b.name)+'</b> has the most incidents: '+b.n+' ('+pct(b.n/s.total)+').');
  if(s.timed){
    const ph=s.hours.indexOf(Math.max(...s.hours));
    out.push('Incidents peak around <b>'+hour12(ph)+'</b>; '+pct(s.periods.night/s.timed)+' happen at night (9 PM to 2 AM).');
  }
  if(s.total>=7){
    const di=s.dows.indexOf(Math.max(...s.dows));
    out.push('<b>'+DOWF[di]+'</b> is the busiest weekday ('+pct(s.dows[di]/s.total)+').');
  }
  out.push(pct(s.closed/s.total)+' of cases are solved or cleared; '+s.active+' remain active.');
  if(s.prev){
    if(s.prev.n>0){
      const d=(s.total-s.prev.n)/s.prev.n;
      out.push('Compared with the previous '+s.prev.len+' days ('+s.prev.n+' incidents), incidents are '+(d>0?'up ':d<0?'down ':'unchanged')+(d===0?'':pct(Math.abs(d)))+'.');
    }else out.push('There were no matching incidents in the previous '+s.prev.len+' days to compare with.');
  }
  return out;
}

function summarySlide(){
  const s=ctx.s;
  let sub='',tone='';
  if(s.prev&&s.prev.n>0){
    const d=(s.total-s.prev.n)/s.prev.n;
    sub=(d>0?'▲ ':d<0?'▼ ':'')+(d===0?'No change':pct(Math.abs(d)))+' vs previous '+s.prev.len+' days';
    tone=d>0?'up':d<0?'down':'';
  }
  const body='<div class="kpi-row">'
    +kpi(String(s.total),'Total incidents',sub,tone)
    +kpi(pct(s.closed/s.total),'Solved / cleared',s.closed+' of '+s.total+' cases')
    +kpi(String(s.active),'Active cases','Under or ongoing investigation')
    +kpi(s.perWeek.toFixed(1),'Average per week','Over '+plural(s.days,'day'))
    +'</div><h3 class="sl-h3">Key findings</h3><ul class="find">'+findings().map(f=>'<li>'+f+'</li>').join('')+'</ul>';
  return slide('Overview','Summary',body);
}

function trendSlide(){
  const s=ctx.s;
  const tb=trendBuckets(ctx.rows,ctx.range);
  const counts=tb.out.map(b=>b.n);
  const unit=tb.gran;
  const ma=counts.map((_,i)=>{
    const a=counts.slice(Math.max(0,i-2),i+1);
    return +(a.reduce((x,y)=>x+y,0)/a.length).toFixed(2);
  });
  const maxN=Math.max(...counts);
  const peak=tb.out[counts.indexOf(maxN)];
  const avg=s.total/Math.max(1,counts.length);
  const last=counts[counts.length-1],before=counts.length>1?counts[counts.length-2]:null;
  const svg=lineSVG({w:700,h:500,labels:tb.out.map(b=>tb.label(b.start,false)),values:counts,
    highlight:maxN>0?counts.indexOf(maxN):-1,line:counts.length>=4?ma:null,
    yTitle:'Incidents',xTitle:tb.gran==='month'?'Month':tb.gran==='week'?'Week starting (Monday)':'Day',
    showValues:counts.length<=16,label:'Incidents over time'});
  const side='<div class="side">'
    +'<div class="mini"><span>Busiest '+unit+'</span><b>'+esc(tb.label(peak.start,true))+'</b><i>'+maxN+' incidents</i></div>'
    +'<div class="mini"><span>Average per '+unit+'</span><b>'+avg.toFixed(1)+'</b></div>'
    +(before!==null?'<div class="mini"><span>Latest '+unit+'</span><b>'+last+'</b><i>'+(last-before>=0?'+':'')+(last-before)+' vs the '+unit+' before</i></div>':'')
    +(counts.length>=4?'<div class="mini"><span>Dashed orange line</span><i>3-'+unit+' moving average</i></div>':'')
    +'</div>';
  return slide('Trend','Incidents Over Time','<div class="two"><div class="chart">'+svg+'</div>'+side+'</div>');
}

function typesSlide(){
  const s=ctx.s;
  const donut=donutSVG({size:470,items:s.byType.map(t=>({value:t.n,color:t.color})),centerBig:String(s.total),centerSmall:'incidents',label:'Crime type share'});
  const rows=s.byType.map(t=>'<tr><td><i class="dot" style="background:'+t.color+'"></i>'+esc(t.name)+'</td><td class="num">'+t.n+'</td><td class="num">'+pct(t.n/s.total)+'</td><td class="num">'+pct(t.closed/t.n)+'</td></tr>').join('');
  return slide('Crime types','Crime Type Breakdown',
    '<div class="two"><div class="chart center">'+donut+'</div><div class="tbl-box"><table class="rt"><thead><tr><th>Crime type</th><th class="num">Incidents</th><th class="num">Share</th><th class="num">Solved / cleared</th></tr></thead><tbody>'+rows+'</tbody></table></div></div>');
}

function barangaysSlide(){
  const s=ctx.s;
  const list=s.byBrgy;
  const svg=hbarSVG({w:540,h:Math.max(300,list.length*68),labels:list.map(b=>b.name),values:list.map(b=>b.n),
    colors:list.map(b=>b.risk==='High'?'#E8323A':b.risk==='Medium'?'#D97706':'#1A5CFF'),label:'Incidents by barangay'});
  const rows=list.map((b,i)=>'<tr><td class="num">'+(i+1)+'</td><td class="strong">'+esc(b.name)+'</td><td class="num">'+b.n+'</td><td>'+esc(b.top?b.top.name:'None')+'</td><td>'+esc(b.peak?b.peak.label:'N/A')+'</td><td><span class="bd '+b.risk.toLowerCase()+'">'+b.risk+'</span></td></tr>').join('');
  return slide('Barangays','Incidents by Barangay',
    '<div class="two brgy"><div class="chart">'+svg+'<div class="legend"><span><i class="dot" style="background:#E8323A"></i>High</span><span><i class="dot" style="background:#D97706"></i>Medium</span><span><i class="dot" style="background:#1A5CFF"></i>Low</span></div></div>'
    +'<div class="tbl-box"><table class="rt"><thead><tr><th class="num">#</th><th>Barangay</th><th class="num">Incidents</th><th>Top crime</th><th>Peak period</th><th>Risk</th></tr></thead><tbody>'+rows+'</tbody></table></div></div>');
}

function timeSlide(){
  const s=ctx.s;
  if(!s.timed)return slide('Time of day','When Incidents Happen','<p class="empty">No incidents in this selection have a valid time.</p>');
  const hourSvg=lineSVG({w:568,h:400,labels:Array.from({length:24},(_,h)=>hour12(h).replace(' ','')),values:s.hours,
    colors:s.hours.map((_,h)=>periodInfo(periodOf(h)).color),every:3,yTitle:'Incidents',label:'Incidents by hour'});
  const heat=heatSVG({w:568,h:370,grid:s.grid,days:DOW,hourLabel:h=>hour12(h).replace(' ',''),label:'Weekday by hour'});
  const ph=s.hours.indexOf(Math.max(...s.hours));
  const topP=PERIODS.slice().sort((a,b)=>s.periods[b.key]-s.periods[a.key])[0];
  let best={n:-1,d:0,h:0};
  s.grid.forEach((row,d)=>row.forEach((n,h)=>{if(n>best.n)best={n,d,h};}));
  const leg=PERIODS.map(p=>'<span><i class="dot" style="background:'+p.color+'"></i>'+p.label+' '+pct(s.periods[p.key]/s.timed)+'</span>').join('');
  return slide('Time of day','When Incidents Happen',
    '<div class="two even"><div class="chart"><h3 class="sl-h3">By hour</h3>'+hourSvg+'<div class="legend">'+leg+'</div>'
    +'<p class="cap">Busiest hour: <b>'+hour12(ph)+'</b> ('+s.hours[ph]+'). Busiest period: <b>'+topP.label+'</b> ('+topP.range+').</p></div>'
    +'<div class="chart"><h3 class="sl-h3">By weekday and hour</h3>'+heat
    +'<p class="cap">Busiest slot: <b>'+DOWF[best.d]+' around '+hour12(best.h)+'</b> ('+plural(best.n,'incident')+').</p></div></div>');
}

function hotspotsSlide(){
  const P=prepare(ctx.rows);
  if(!P.length)return slide('Hotspots','Hotspot Map','<p class="empty">No incidents with coordinates in this selection.</p>');
  let clusters=[],hotList=[];
  const clustered=P.length>=MIN_HOTSPOT_POINTS;
  if(clustered){
    const fit=fitClusters(P);
    clusters=fit.clusters.filter(c=>c.size>0);
    hotList=clusters.filter(c=>c.hotspot).sort((a,b)=>b.size-a.size);
    hotList.forEach((c,i)=>{c.rank=i+1;});
  }
  const labelBrgys=BARANGAYS.filter(b=>opt.brgys.has(b)&&BRGY_COORDS[b]).map(b=>({...xy(BRGY_COORDS[b][0],BRGY_COORDS[b][1]),text:b.replace(' (Poblacion)','')}));
  const svg=mapSVG({w:700,h:520,label:'Incident map with hotspots',
    points:P.map(p=>({x:p.x,y:p.y,color:typeColor(p.type)})),
    clusters:clusters.map(c=>({x:c.x,y:c.y,r:c.radius,hot:!!c.hotspot,rank:c.rank})),labels:labelBrgys});
  const typesIn=CRIME_TYPES.filter(ct=>P.some(p=>p.type===ct.name));
  const leg=typesIn.map(t=>'<span><i class="dot" style="background:'+t.color+'"></i>'+esc(t.name)+'</span>').join('');
  let side;
  if(!clustered){
    side='<p class="empty">Hotspots need at least '+MIN_HOTSPOT_POINTS+' located incidents. This selection has '+P.length+'.</p>';
  }else{
    const near=c=>{
      let best=null,bd=Infinity;
      BARANGAYS.forEach(b=>{
        const q=xy(BRGY_COORDS[b][0],BRGY_COORDS[b][1]);
        const d=(q.x-c.x)**2+(q.y-c.y)**2;
        if(d<bd){bd=d;best=b;}
      });
      return best;
    };
    const rows=hotList.slice(0,6).map(c=>{
      const tc={},hc=new Array(24).fill(0);
      c.members.forEach(m=>{tc[m.type]=(tc[m.type]||0)+1;hc[Math.floor(m.hour)%24]++;});
      return '<tr><td><span class="rk">'+c.rank+'</span></td><td class="num">'+c.size+'</td><td>'+esc(topOf(tc).name)+'</td><td>'+hour12(hc.indexOf(Math.max(...hc)))+'</td><td>'+esc(near(c).replace(' (Poblacion)',''))+'</td></tr>';
    }).join('');
    side='<table class="rt"><thead><tr><th></th><th class="num">Incidents</th><th>Top crime</th><th>Peak hour</th><th>Near</th></tr></thead><tbody>'+rows+'</tbody></table>'
      +'<p class="cap">Red circles mark hotspots: areas where incidents cluster, found with K-Means. Together they hold '+pct(hotList.reduce((a,c)=>a+c.size,0)/P.length)+' of the '+P.length+' located incidents.</p>';
  }
  return slide('Hotspots','Hotspot Map','<div class="two map"><div class="chart">'+svg+'<div class="legend">'+leg+'</div></div><div class="tbl-box">'+side+'</div></div>');
}

function arrow(rows,range){
  const span=Math.round((range.hi-range.lo)/DAY)+1;
  if(span<60)return '';
  const end=range.hi;
  const a=rows.filter(c=>{const ms=toMs(c.date);return ms>end-30*DAY&&ms<=end;}).length;
  const b=rows.filter(c=>{const ms=toMs(c.date);return ms>end-60*DAY&&ms<=end-30*DAY;}).length;
  if(a===0&&b===0)return '';
  if(b===0)return '<span class="tr up">▲ new</span>';
  const d=(a-b)/b;
  if(d>0.15)return '<span class="tr up">▲ '+pct(d)+' vs prior 30 days</span>';
  if(d<-0.15)return '<span class="tr down">▼ '+pct(-d)+' vs prior 30 days</span>';
  return '<span class="tr">Steady vs prior 30 days</span>';
}

function focusSlide(){
  const s=ctx.s;
  const P=prepare(ctx.rows);
  const brgyList=BARANGAYS.filter(b=>opt.brgys.has(b));
  const typeNames=CRIME_TYPES.map(c=>c.name).filter(n=>opt.types.has(n));
  const km=evalKMeans(P);
  const lr=brgyList.length>=3?evalRisk(P,brgyList):{ok:false,msg:'Select at least 3 barangays.'};
  const rf=typeNames.length>=2?evalForest(P,typeNames):{ok:false,msg:'Select at least 2 crime types.'};
  const top=s.byBrgy.slice(0,3);
  const cards=top.map((b,i)=>{
    const p=lr.ok?lr.probs[b.name]:null;
    const sug=(b.peak?'Prioritise <b>'+b.peak.label.toLowerCase()+'</b> ('+b.peak.range+') visibility. ':'')
      +(b.top?'Most common: <b>'+esc(b.top.name)+'</b> ('+pct(b.top.n/b.n)+').':'');
    return '<div class="fcard"><div class="fc-h"><span class="rk">'+(i+1)+'</span><b>'+esc(b.name)+'</b><span class="bd '+b.risk.toLowerCase()+'">'+b.risk+'</span></div>'
      +'<div class="fc-s">'+plural(b.n,'incident')+' ('+pct(b.n/s.total)+') '+arrow(b.rows,ctx.range)+'</div>'
      +(p!==null&&p!==undefined?'<div class="fc-s">Next 30 days: <b>'+pct(p)+'</b> chance of above-median activity</div>':'')
      +'<div class="fc-t">'+sug+'</div></div>';
  }).join('');
  const m=(name,color,res,text)=>'<div class="model"><div class="md-h"><i class="dot" style="background:'+color+'"></i><b>'+name+'</b><span class="md-v">'+(res.ok?pct(res.value):'N/A')+'</span></div><div class="md-t">'+text+'</div></div>';
  const beats=(v,b)=>v>b+0.005?'':' Not clearly beating the baseline.';
  const models='<div class="model-box">'
    +m('K-Means hotspots','#1A5CFF',km,km.ok?pct(km.value)+' of the '+km.nTest+' newest incidents fell inside hotspots found from older records. Hotspots cover '+pct(km.area)+' of the area.':'Needs at least 30 located incidents.')
    +m('Logistic Regression','#15803D',lr,lr.ok?'Right on '+pct(lr.value)+' of '+lr.nTest+' unseen cases. Common-answer baseline: '+pct(lr.baseline)+'.'+beats(lr.value,lr.baseline):(lr.msg||'Needs about '+lr.needDays+' days of history. This selection has '+lr.haveDays+'.'))
    +m('Random Forest','#D97706',rf,rf.ok?'Exact crime type right for '+pct(rf.value)+' of '+rf.nTest+' unseen incidents (top 3: '+pct(rf.top3)+'). Baseline: '+pct(rf.baseline)+'.'+beats(rf.value,rf.baseline):(rf.msg||'Needs at least 40 incidents.'))
    +'</div>';
  return slide('Focus areas','Focus Areas and Model Accuracy',
    '<div class="two even"><div><h3 class="sl-h3">Where to focus</h3>'+cards+'</div><div><h3 class="sl-h3">How reliable are the models?</h3>'+models
    +'<p class="cap">Each model learns from older records and is scored on the newest ones it never saw. These are planning aids, not predictions of individual crimes.</p></div></div>');
}

function listSlides(){
  const rows=ctx.rows.slice().reverse();
  const shown=rows.slice(0,LIST_MAX);
  const pages=[];
  for(let i=0;i<shown.length;i+=LIST_PER_SLIDE)pages.push(shown.slice(i,i+LIST_PER_SLIDE));
  return pages.map((pg,i)=>{
    const body=pg.map(c=>'<tr><td class="num">'+esc(c.id)+'</td><td>'+esc(c.date)+'</td><td>'+esc(c.time)+'</td><td><i class="dot" style="background:'+typeColor(c.type)+'"></i>'+esc(c.type)+'</td><td>'+esc(c.barangay)+'</td><td>'+esc(c.location)+'</td><td>'+esc(c.modus)+'</td><td>'+esc(c.status)+'</td></tr>').join('');
    const note=i===0&&rows.length>shown.length?'<p class="cap">Showing the newest '+LIST_MAX+' of '+rows.length+' incidents.</p>':'';
    return slide('Appendix','Incident List ('+(i+1)+' of '+pages.length+')',
      note+'<table class="rt small"><thead><tr><th class="num">ID</th><th>Date</th><th>Time</th><th>Crime type</th><th>Barangay</th><th>Location</th><th>Modus</th><th>Status</th></tr></thead><tbody>'+body+'</tbody></table>');
  });
}

function buildSlides(){
  const {range,rows,prev}=selectRows();
  const s=computeStats(rows,range,prev);
  ctx={range,rows,s,foot:'Cainta Crime Map  |  '+periodLabel(range)+'  |  '+filterText()};
  const has=k=>opt.sections.has(k);
  const out=[coverSlide()];
  if(has('summary'))out.push(summarySlide());
  if(has('trend'))out.push(trendSlide());
  if(has('types'))out.push(typesSlide());
  if(has('barangays'))out.push(barangaysSlide());
  if(has('time'))out.push(timeSlide());
  if(has('hotspots'))out.push(hotspotsSlide());
  if(has('focus'))out.push(focusSlide());
  if(has('list'))listSlides().forEach(x=>out.push(x));
  const n=out.length;
  let p=0;
  return out.map(h=>{p++;return h.replace('{{P}}',String(p)).replace('{{N}}',String(n));});
}

/* --------------------------------------- UI --------------------------------------- */

function chip(group,value,label,checked,color){
  const id='rep-'+group+'-'+value.replace(/[^a-z0-9]/gi,'');
  return '<label class="chip" for="'+id+'"><input type="checkbox" id="'+id+'" data-g="'+group+'" value="'+esc(value)+'"'+(checked?' checked':'')+'/>'
    +(color?'<i class="dot" style="background:'+color+'"></i>':'')+'<span>'+esc(label)+'</span></label>';
}

function build(){
  if(built)return;
  built=true;
  const modal=document.createElement('div');
  modal.id='rep-modal';
  modal.className='rep-modal hidden';
  modal.setAttribute('role','dialog');
  modal.setAttribute('aria-modal','true');
  modal.setAttribute('aria-labelledby','rep-title');
  modal.innerHTML=
    '<div class="rep-box"><div class="rep-hd"><h3 id="rep-title"><i class="fa-solid fa-file-pdf"></i> Export Crime Report</h3>'
    +'<button type="button" class="icon-btn" id="rep-x" aria-label="Close"><i class="fa-solid fa-xmark"></i></button></div>'
    +'<div class="rep-bd">'
    +'<div class="rep-sec"><div class="rep-lbl">Timeframe</div><div class="rep-row">'
    +'<select id="rep-preset" aria-label="Timeframe">'+PRESETS.map(p=>'<option value="'+p[0]+'">'+p[1]+'</option>').join('')+'</select>'
    +'<span id="rep-dates" class="rep-dates hidden"><input type="date" id="rep-from" aria-label="From date"/><span>to</span><input type="date" id="rep-to" aria-label="To date"/></span></div></div>'
    +'<div class="rep-sec"><div class="rep-lbl">Crime types <span class="rep-links"><button type="button" data-all="types">All</button><button type="button" data-none="types">None</button></span></div>'
    +'<div class="chips" id="rep-types">'+CRIME_TYPES.map(c=>chip('types',c.name,c.name,true,c.color)).join('')+'</div></div>'
    +'<div class="rep-sec"><div class="rep-lbl">Barangays <span class="rep-links"><button type="button" data-all="brgys">All</button><button type="button" data-none="brgys">None</button></span></div>'
    +'<div class="chips" id="rep-brgys">'+BARANGAYS.map(b=>chip('brgys',b,b,true)).join('')+'</div></div>'
    +'<div class="rep-sec"><div class="rep-lbl">Slides to include</div><div class="chips" id="rep-sections">'+SECTIONS.map(x=>chip('sections',x[0],x[1],x[0]!=='list')).join('')+'</div></div>'
    +'<div class="rep-sec"><label class="rep-lbl" for="rep-by">Prepared by (optional)</label><input type="text" id="rep-by" maxlength="80" placeholder="Name or unit"/></div>'
    +'</div><div class="rep-ft"><span id="rep-count" class="rep-count"></span><div class="rep-btns">'
    +'<button type="button" class="btn btn-ghost" id="rep-cancel">Cancel</button>'
    +'<button type="button" class="btn btn-primary" id="rep-go"><i class="fa-solid fa-display"></i> Generate report</button></div></div></div>';
  document.body.appendChild(modal);

  const prev=document.createElement('div');
  prev.id='rep-preview';
  prev.className='rep-preview hidden';
  prev.innerHTML=
    '<div class="rep-bar"><button type="button" class="btn btn-ghost" id="rep-back"><i class="fa-solid fa-arrow-left"></i> Options</button>'
    +'<span class="rep-pn" id="rep-pn"></span>'
    +'<button type="button" class="btn btn-primary" id="rep-print"><i class="fa-solid fa-file-arrow-down"></i> Save as PDF</button>'
    +'<button type="button" class="btn btn-ghost" id="rep-close">Close</button></div>'
    +'<div class="rep-hint">In the print window choose <b>Save as PDF</b> as the destination.</div>'
    +'<div class="rep-stage" id="rep-stage"></div>';
  document.body.appendChild(prev);

  modal.addEventListener('change',onChange);
  modal.addEventListener('input',e=>{if(e.target.id==='rep-by')opt.by=e.target.value;});
  modal.addEventListener('click',e=>{
    const b=e.target.closest('[data-all],[data-none]');
    if(b){
      const g=b.dataset.all||b.dataset.none;
      const on=!!b.dataset.all;
      modal.querySelectorAll('input[data-g="'+g+'"]').forEach(i=>{i.checked=on;});
      syncSets();
      refreshCount();
      return;
    }
    if(e.target===modal)closeModal();
  });
  $('rep-x').addEventListener('click',closeModal);
  $('rep-cancel').addEventListener('click',closeModal);
  $('rep-go').addEventListener('click',generate);
  $('rep-back').addEventListener('click',()=>{closePreview();openModalOnly();});
  $('rep-close').addEventListener('click',closePreview);
  $('rep-print').addEventListener('click',doPrint);
  document.addEventListener('keydown',e=>{
    if(e.key!=='Escape')return;
    if(!$('rep-preview').classList.contains('hidden'))closePreview();
    else if(!$('rep-modal').classList.contains('hidden'))closeModal();
  });
  window.addEventListener('resize',fitStage);
}

function syncSets(){
  const m=$('rep-modal');
  const get=g=>new Set([...m.querySelectorAll('input[data-g="'+g+'"]:checked')].map(i=>i.value));
  opt.types=get('types');
  opt.brgys=get('brgys');
  opt.sections=get('sections');
}

function onChange(e){
  const t=e.target;
  if(t.id==='rep-preset'){
    opt.preset=t.value;
    $('rep-dates').classList.toggle('hidden',t.value!=='custom');
  }else if(t.id==='rep-from')opt.from=t.value;
  else if(t.id==='rep-to')opt.to=t.value;
  else if(t.dataset&&t.dataset.g)syncSets();
  refreshCount();
}

function refreshCount(){
  const el=$('rep-count'),go=$('rep-go');
  const {range,rows}=selectRows();
  let msg,ok=true;
  if(range.bad){msg='The start date is after the end date.';ok=false;}
  else if(!opt.types.size||!opt.brgys.size){msg='Select at least one crime type and one barangay.';ok=false;}
  else if(!rows.length){msg='No incidents match these choices.';ok=false;}
  else msg=plural(rows.length,'incident')+' match.';
  if(ok&&!opt.sections.size){msg+=' Cover page only.';}
  el.textContent=msg;
  el.classList.toggle('bad',!ok);
  go.disabled=!ok;
}

function openModalOnly(){
  $('rep-modal').classList.remove('hidden');
  refreshCount();
}

export function openReport(){
  build();
  if(!state.crimeData.length){showToast('There are no records to report on yet','error');return;}
  opt.types=new Set(CRIME_TYPES.map(c=>c.name));
  opt.brgys=new Set(BARANGAYS);
  opt.preset='all';opt.from='';opt.to='';
  const m=$('rep-modal');
  m.querySelectorAll('input[data-g="types"],input[data-g="brgys"]').forEach(i=>{i.checked=true;});
  m.querySelectorAll('input[data-g="sections"]').forEach(i=>{i.checked=i.value!=='list';});
  $('rep-preset').value='all';
  $('rep-from').value='';$('rep-to').value='';
  $('rep-dates').classList.add('hidden');
  syncSets();
  openModalOnly();
  $('rep-preset').focus();
}

function closeModal(){
  $('rep-modal').classList.add('hidden');
}

function closePreview(){
  $('rep-preview').classList.add('hidden');
  document.body.classList.remove('rep-on');
  $('rep-stage').replaceChildren();
}

function fitStage(){
  const pv=$('rep-preview');
  if(!pv||pv.classList.contains('hidden'))return;
  const z=Math.min(1,(pv.clientWidth-40)/1280);
  $('rep-stage').style.zoom=String(z);
}

function generate(){
  const btn=$('rep-go');
  btn.disabled=true;
  setTimeout(()=>{
    try{
      const slides=buildSlides();
      $('rep-stage').innerHTML=slides.join('');
      $('rep-pn').textContent=plural(slides.length,'slide');
      closeModal();
      $('rep-preview').classList.remove('hidden');
      document.body.classList.add('rep-on');
      $('rep-preview').scrollTop=0;
      fitStage();
      try{
        Promise.resolve(logAction('PDF Report Generated',ctx.s.total+' incidents, '+periodLabel(ctx.range)+', '+filterText(),'exp')).catch(()=>{});
      }catch(e){/* audit is best effort */}
    }catch(err){
      showToast('Could not build the report','error');
    }finally{
      btn.disabled=false;
    }
  },30);
}

function doPrint(){
  const old=document.title;
  document.title='Cainta-Crime-Report-'+new Date().toISOString().slice(0,10);
  const restore=()=>{document.title=old;window.removeEventListener('afterprint',restore);};
  window.addEventListener('afterprint',restore);
  window.print();
}

export function initReport(){
  build();
  ['pdf-btn','report-btn'].forEach(id=>{
    const el=$(id);
    if(el)el.addEventListener('click',openReport);
  });
}
