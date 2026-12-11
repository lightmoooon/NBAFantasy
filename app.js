const $ = id => document.getElementById(id);
const node = (tag, text) => Object.assign(document.createElement(tag), {textContent:text ?? ''});
const clean = value => String(value).normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g,'');
const statKeys = ['MIN','PTS','REB','AST','3PM','STL','BLK','TO'];
const metrics = ['PTS','REB','AST','3PM','STL','BLK','TO','FG%','FT%'];
const labels = {'PTS':'得分','REB':'籃板','AST':'助攻','3PM':'三分','STL':'抄截','BLK':'阻攻','TO':'失誤','FG%':'投籃命中率','FT%':'罰球命中率'};
const taipei = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei',dateStyle:'short'}).format(new Date());
let league, visible = 25, mode = 'live', generation = 0;
const logs = new Map();
const sample = { name:'範例聯盟',scoring:'head',season:2026,updated:new Date().toISOString(),nextDay:taipei(),
  categories:metrics.map(label=>({label})), teams:[
    {key:'demo1',mine:true,name:'我的範例隊',players:[{key:'a',name:'範例後衛 A',positions:'PG,SG',nba:'DEMO'},{key:'b',name:'範例前鋒 B',positions:'SF,PF',nba:'DEMO'}]},
    {key:'demo2',name:'範例對手',players:[{key:'c',name:'範例中鋒 C',positions:'C',nba:'DEMO'},{key:'d',name:'範例控衛 D',positions:'PG',nba:'DEMO'}]},
  ],pool:[{key:'e',name:'範例中鋒 E',positions:'C',status:'FA',nba:'DEMO'},{key:'f',name:'範例後衛 F',positions:'PG,SG',status:'FA',nba:'DEMO'},{key:'g',name:'範例前鋒 G',positions:'PF',status:'W',nba:'DEMO'}],activity:{e:3,f:1},hasActivity:true};
function request(url){return fetch(url).then(async r=>{const data=await r.json();if(!r.ok)throw new Error(data.error);return data;});}
function options(select, items, key, label, current){
  select.replaceChildren(...items.map(x=>new Option(x[label],x[key])));
  if(items.some(x=>x[key]===current))select.value=current;
}
function addsSnapshot(){
  try{return JSON.parse(localStorage.getItem('yahoo-adds:'+ $('league').value)||'null');}catch{return null;}
}
function ranking(){
  const imported=addsSnapshot();
  if(imported?.day===taipei())return {counts:imported.counts,label:'Yahoo Fantasy Players 頁的 Adds（本日匯入）'};
  if(league.hasActivity)return {counts:league.activity,label:'聯盟近期成功 ADD 次數（Yahoo 交易紀錄，最多 25 筆交易）'};
  return {counts:{},label:'Yahoo Adds 暫無資料，依球員姓名排列'};
}
function rankPlayers(){
  const {counts,label}=ranking();
  $('rankingSource').textContent=label+(addsSnapshot()?.day && addsSnapshot().day!==taipei()?'。上一份匯入資料已過期。':'。');
  const filter=$('search').value.trim().toLowerCase(), pos=$('position').value, include=$('availability').value==='all';
  const filtered=league.pool.filter(p=>(include||p.status==='FA')&&p.name?.toLowerCase().includes(filter)&&(!pos||p.positions.split(/[,\s]+/).includes(pos)))
    .sort((a,b)=>(counts[b.key]??-1)-(counts[a.key]??-1)||a.name.localeCompare(b.name));
  $('players').replaceChildren(...filtered.slice(0,visible).map((p,i)=>playerCard(p, (i+1)+'. ',counts[p.key])));
  if(!filtered.length)$('players').append(node('p','目前沒有符合條件的球員。'));
  $('more').hidden=filtered.length<=visible;
}
function playerCard(person,prefix='',add){
  const box=node('details');
  const status=person.status==='FA'?' · 自由球員':person.status==='W'?' · 待認領':'';
  box.append(node('summary',prefix+person.name+' · '+(person.positions||'位置未公布')+status+(person.injury?' · '+person.injury:'')+(add===undefined?'':' · Adds '+add)));
  const content=node('div');box.append(content);
  box.addEventListener('toggle',async()=>{
    if(!box.open||content.children.length)return;
    content.append(node('p','查詢最近 8 場實際出賽…'));
    try{const data=await findLog(person);content.replaceChildren(statsTable(data));}
    catch(error){content.replaceChildren(node('p',error.message)); const retry=node('button','重試');retry.onclick=()=>{content.replaceChildren();box.open=false;setTimeout(()=>box.open=true,100);};content.append(retry);}
  });
  return box;
}
function findLog(person){
  const key=(league.season||'')+':'+person.key;
  if(!logs.has(key)){
    const params=new URLSearchParams({name:person.name,team:person.nba||'',season:league.season||''});
    const pending=mode==='demo'?Promise.resolve(demoLog(person)):request('/api/log?'+params);
    logs.set(key,pending.catch(error=>{logs.delete(key);throw error;}));
  }
  return logs.get(key);
}
function demoLog(person){
  const base=person.key.charCodeAt(0)-96;
  return {games:Array.from({length:8},(_,i)=>({date:'2026-12-'+String(10-i).padStart(2,'0'),opponent:'DEMO', stats:{MIN:28+i%3,PTS:9+base+i%4,REB:base+1,AST:8-base,'3PT':'2-5',STL:1,BLK:base%3,TO:2,FG:'5-11',FT:'2-3'}}))};
}
function rawValue(stats,key){
  const aliases={MIN:['MIN','minutes'],PTS:['PTS','points'],REB:['REB','rebounds'],AST:['AST','assists'],'3PM':['3PM','3PT','threePointFieldGoalsMade','threePointFieldGoalsMade-threePointFieldGoalsAttempted'],STL:['STL','steals'],BLK:['BLK','blocks'],TO:['TO','TOV','turnovers'],FG:['FG','fieldGoalsMade-fieldGoalsAttempted'],FT:['FT','freeThrowsMade-freeThrowsAttempted']};
  return aliases[key]?.map(x=>stats[x]).find(v=>v!==undefined && v!==null && v!=='');
}
function numeric(stats,key){
  const value=rawValue(stats,key);
  if(value===undefined || value==='--')return NaN;
  if(key==='MIN'&&String(value).includes(':')){const [m,s]=String(value).split(':').map(Number);return m+s/60;}
  return Number(String(value).split('-')[0]);
}
function statsTable(data){
  if(!data.games.length)return node('p','來源未提供此賽季出賽紀錄。');
  const wrap=node('div');wrap.className='scroll';wrap.tabIndex=0;
  const table=node('table'), head=table.createTHead().insertRow(), body=table.createTBody();
  for(const title of ['美東日期','對手','分鐘','得分','籃板','助攻','三分','抄截','阻攻','失誤'])head.append(node('th',title));
  for(const game of data.games){
    const row=body.insertRow(),time=new Date(game.date);
    const day=game.date.length===10?game.date:new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York', dateStyle:'short'}).format(time);
    [day,game.opponent,...statKeys.map(k=>{const n=numeric(game.stats,k);return Number.isFinite(n)?Number(n.toFixed(1)):'—';})].forEach(value=>row.insertCell().textContent=value);
  }
  const row=table.createTFoot().insertRow();row.insertCell().textContent=data.games.length+' 場場均';row.insertCell();
  for(const k of statKeys){const v=data.games.map(g=>numeric(g.stats,k)).filter(Number.isFinite);row.insertCell().textContent=v.length?(v.reduce((a,b)=>a+b,0)/v.length).toFixed(1):'—';}
  wrap.append(table);
  if(data.url){const a=node('a','ESPN 逐場來源');a.href=data.url;wrap.append(a);}
  return wrap;
}
function renderTeam(){
  const team=league.teams.find(t=>t.key===$('team').value);
  $('rosterPlayers').replaceChildren(...(team?.players||[]).map(p=>playerCard(p)));
  if(!team?.players.length)$('rosterPlayers').append(node('p','Yahoo 未回傳這支球隊的陣容。'));
  $('recommendations').replaceChildren();$('progress').textContent='';
}
function show(){
  $('dashboard').hidden=false;
  options($('team'),league.teams,'key','name',$('team').value||league.teams.find(t=>t.mine)?.key);
  $('updated').textContent=(mode==='demo'?'範例資料 · ':'Yahoo 資料更新 · ')+ new Date(league.updated).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'})+' 台灣時間';
  if(league.dailyUpdated) $('updated').textContent+=' · 上次夜間更新 '+new Date(league.dailyUpdated).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'});
  $('poolinfo').textContent='共 '+league.pool.filter(p=>p.status==='FA').length+' 位可立即加入，'+league.pool.filter(p=>p.status==='W').length+' 位待認領。';
  $('scoring').textContent='計分方式 '+(league.scoring||'未知')+' · '+(league.categories.map(c=>c.label).join('／')||'未提供聯盟計分項目');
  $('importStatus').textContent='';$('adds').value='';
  rankPlayers();renderTeam();
}
async function load(force=false){
  const marker=++generation;
  if(mode==='demo'){league=sample;show();return;}
  $('refresh').disabled=true;
  $('updated').textContent='正在向 Yahoo 查詢…';
  try{
    const data=await request('/api/league?id='+encodeURIComponent($('league').value)+(force?'&refresh=1':''));
    if(marker!==generation)return;
    league=data;logs.clear();show();
  }catch(error){
    if(marker!==generation)return;
    $('updated').textContent='更新失敗。'+error.message;
    $('connection').textContent='Yahoo 查詢失敗。'+error.message;
  }finally{if(marker===generation)$('refresh').disabled=false;}
}
function averages(games){
  const result={};
  for(const metric of metrics){
    if(metric.endsWith('%')){
      const amounts=games.map(g=>String(rawValue(g.stats,metric.slice(0,2))||'').split('-').map(Number)).filter(pair=>pair.length===2&&pair.every(Number.isFinite));
      const att=amounts.reduce((a,p)=>a+p[1],0);
      if(att)result[metric]=amounts.reduce((a,p)=>a+p[0],0)/att;
    }else{
      const values=games.map(g=>numeric(g.stats,metric)).filter(Number.isFinite);
      if(values.length)result[metric]=values.reduce((a,b)=>a+b,0)/values.length;
    }
  }
  return result;
}
const avg=(values)=>values.length?values.reduce((a,b)=>a+b,0)/values.length:NaN;
$('analyze').onclick=async()=>{
  const snapshot=league, team=snapshot.teams.find(t=>t.key===$('team').value), marker=generation;
  if(!team)return;
  const button=$('analyze');button.disabled=true;
  $('recommendations').replaceChildren();
  const {counts}=ranking();
  const prospects=snapshot.pool.filter(p=>p.status==='FA').sort((a,b)=>(counts[b.key]??-1)-(counts[a.key]??-1)).slice(0,20);
  const people=[...new Map([...snapshot.teams.flatMap(t=>t.players),...prospects].map(p=>[p.key,p])).values()];
  const data=new Map();
  try{
    for(let i=0;i<people.length;i+=6){
      if(marker!==generation||$('team').value!==team.key)return;
      $('progress').textContent='已查詢 '+i+' / '+people.length+' 位球員';
      const group=people.slice(i,i+6);
      const values=await Promise.allSettled(group.map(findLog));
      values.forEach((r,j)=>{if(r.status==='fulfilled'&&r.value.games.length>=3)data.set(group[j].key,averages(r.value.games));});
    }
    if(marker!==generation||$('team').value!==team.key)return;
    const trend=$('recommendations');
    const pointsMode=/point/i.test(snapshot.scoring||'');
    const categoryAlias={'3PTM':'3PM','3PT':'3PM','TOV':'TO'};
    const active=pointsMode?[]:Array.from(new Set(snapshot.categories.map(c=>{const code=String(c.label||'').toUpperCase();return categoryAlias[code]||code;}).filter(c=>metrics.includes(c))));
    if(pointsMode){
      const weighting=snapshot.categories.map(c=>{const label=String(c.label||'').toUpperCase();return {label:categoryAlias[label]||label,value:c.value===undefined||c.value===null||c.value===''?NaN:Number(c.value)};}).filter(c=>Number.isFinite(c.value));
      if(!weighting.length||weighting.some(c=>!metrics.includes(c.label))){trend.append(node('p','Yahoo 回傳的計分權重不完整，請參考個人近況；暫無法產出可靠的積分制交易比較。'));return;}
      const score=p=>{const s=data.get(p.key);return s&&weighting.every(c=>Number.isFinite(s[c.label]))?weighting.reduce((x,c)=>x+s[c.label]*c.value,0):NaN;};
      const best=prospects.filter(p=>Number.isFinite(score(p))).sort((a,b)=>score(b)-score(a)).slice(0,3);
      const your=team.players.filter(p=>Number.isFinite(score(p))).sort((a,b)=>score(a)-score(b));
      const worst=your.find(p=>!p.injury);
      const trades=snapshot.teams.filter(t=>t.key!==team.key).flatMap(t=>t.players.filter(p=>!p.injury&&Number.isFinite(score(p))).map(p=>({p,t})));
      trend.append(node('h3','積分制補強'));
      best.forEach(p=>trend.append(node('p',p.name+' · '+p.positions+'，近期每場 '+score(p).toFixed(1)+' 分'+(worst?'；與 '+worst.name+' 相差 '+(score(p)-score(worst)).toFixed(1)+' 分':''))));
      trend.append(node('h3','可詢價的交易對象'));
      if(your.length)trades.filter(({p})=>your.some(g=>!g.injury&&score(p)>score(g)&&score(p)-score(g)<=Math.max(3,Math.abs(score(p))*.15))).slice(0,4).forEach(({p,t})=>{
        const give=[...your].reverse().find(g=>!g.injury&&score(p)>score(g)&&score(p)-score(g)<=Math.max(3,Math.abs(score(p))*.15));
        trend.append(node('p','向 '+t.name+' 詢價 '+p.name+'，可用 '+give.name+' 作為討論起點。近況場均差 '+(score(p)-score(give)).toFixed(1)+' 分。'));
      });
      return;
    }
    if(!active.length){trend.append(node('p','Yahoo 未回傳可識別的分類項目，暫不產生交易建議。'));return;}
    const profiles=snapshot.teams.map(t=>({t,stats:Object.fromEntries(active.map(k=>[k,avg(t.players.map(p=>data.get(p.key)?.[k]).filter(Number.isFinite))]))}));
    const own=profiles.find(p=>p.t.key===team.key);
    const weakness=active.map(k=>{
      const ls=profiles.map(p=>p.stats[k]).filter(Number.isFinite);
      const s=own.stats[k];
      return {k,rank:Number.isFinite(s)&&ls.length>1?1+ls.filter(x=>k==='TO'?x<s:x>s).length:Infinity,count:ls.length};
    }).filter(x=>Number.isFinite(x.rank)).sort((a,b)=>b.rank/b.count-a.rank/a.count).slice(0,3);
    trend.append(node('h3','分類制補強'));
    if(!weakness.length){trend.append(node('p','陣容出賽數據覆蓋不足。'));return;}
    weakness.forEach(({k,rank,count})=>trend.append(node('p',labels[k]+' · 近期場均估計排名 '+rank+' / '+count)));
    const strengths=active.filter(k=>!weakness.some(w=>w.k===k));
    const sign=k=>k==='TO'?-1:1;
    const scale=k=>{const vals=[...data.values()].map(x=>x[k]).filter(Number.isFinite);const mean=avg(vals);return Math.sqrt(avg(vals.map(v=>(v-mean)**2)))||1;};
    const delta=(add, drop, keys)=>avg(keys.map(k=>sign(k)*((data.get(add.key)?.[k]??NaN)-(data.get(drop.key)?.[k]??NaN))/scale(k)).filter(Number.isFinite));
    const healthy=team.players.filter(p=>data.has(p.key)&&!p.injury);
    const weak=weakness.map(x=>x.k);
    const adds=prospects.filter(p=>!p.injury&&data.has(p.key)).flatMap(p=>healthy.filter(g=>g.positions.split(',').some(x=>p.positions.split(',').includes(x))).map(g=>({p,g,gain:delta(p,g,weak)}))).filter(x=>x.gain>0).sort((a,b)=>b.gain-a.gain);
    trend.append(node('h3','可 ADD 的替換'));
    const unique=adds.filter((x,i)=>adds.findIndex(y=>y.p.key===x.p.key)===i).slice(0,3);
    if(!unique.length)trend.append(node('p','目前候選中未找到同位置且能改善弱項的替換。'));
    unique.forEach(({p,g})=>trend.append(node('p','可比較 '+p.name+' 與 '+g.name+'。優先看 '+weak.map(k=>labels[k]).join('、')+' 的近期差距。')));
    trend.append(node('h3','可討論的雙向交易'));
    const talks=[];
    for(const other of profiles.filter(x=>x.t.key!==team.key)){
      const need=strengths.filter(k=>sign(k)*(other.stats[k]-own.stats[k])<0);
      if(!need.length)continue;
      for(const p of other.t.players.filter(p=>!p.injury&&data.has(p.key)))for(const g of healthy){
        const mine=delta(p,g,weak), theirs=delta(g,p,need);
        if(mine>.15&&theirs>.15)talks.push({p,g,other,mine,theirs,need});
      }
    }
    talks.sort((a,b)=>Math.min(b.mine,b.theirs)-Math.min(a.mine,a.theirs));
    const picks=talks.filter((x,i)=>talks.findIndex(y=>y.p.key===x.p.key)===i).slice(0,4);
    if(!picks.length)trend.append(node('p','目前未找到雙方近期數據都能受益的一換一組合。'));
    picks.forEach(({p,g,other,need})=>trend.append(node('p','可問 '+other.t.name+'，用 '+g.name+' 換 '+p.name+'。你補 '+weak.map(k=>labels[k]).join('、')+'，對方可補 '+need.map(k=>labels[k]).join('、')+'。')));
    trend.append(node('p','分類排名以球員近期場均做比較，命中率先按各球員出手計算。未納入未來賽程、交易意願或每週先發配置。'));
  }finally{button.disabled=false;$('progress').textContent='取得 '+data.size+' / '+people.length+' 位球員至少 3 場紀錄。';}
};
$('saveAdds').onclick=()=>{
  const byName=new Map(league.pool.map(p=>[clean(p.name),p.key]));
  const counts=Object.create(null);
  for(const line of $('adds').value.split(/\r?\n/)){
    const match=line.match(/^(.+?)(?:\t|\s{2,})\s*([\d,]+)\s*$/);
    if(!match)continue;
    const key=byName.get(clean(match[1]));
    const n=Number(match[2].replaceAll(',',''));
    if(key&&Number.isSafeInteger(n))counts[key]=n;
  }
  const count=Object.keys(counts).length;
  $('importStatus').textContent=count?'已配對 '+count+' 位目前可用的球員。':'沒有配對成功。每行請貼球員全名、Tab、Adds。';
  if(!count)return;
  localStorage.setItem('yahoo-adds:'+$('league').value,JSON.stringify({day:taipei(),counts}));
  rankPlayers();
};
for(const id of ['search','position','availability'])$(id).oninput=()=>{visible=25;rankPlayers();};
$('more').onclick=()=>{visible+=25;rankPlayers();};
$('team').onchange=renderTeam;
$('league').onchange=()=>{visible=25;load();};
$('refresh').onclick=()=>load(true);
$('demo').onclick=()=>{mode='demo';options($('league'),[{id:'demo',name:'範例聯盟'}],'id','name');load();};
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&mode==='live'&&league?.nextDay!==taipei()&&league)load();});
setInterval(async()=>{
  if(document.hidden||mode!=='live'||!league||$('refresh').disabled)return;
  const id=$('league').value;
  try{
    const updated=await request('/api/league?id='+encodeURIComponent(id));
    if($('league').value===id&&(updated.updated!==league.updated||updated.dailyUpdated!==league.dailyUpdated)){league=updated;generation++;logs.clear();show();}
  }catch(error){$('updated').textContent='自動更新失敗。'+error.message;}
}, 900000);
async function start(){
  if (location.hostname.endsWith('.github.io')) {
    $('demo').hidden=false;
    try {
      const config=await request(new URL('dashboard-config.json',location.href));
      const target=new URL(config.dashboardUrl);
      if(target.protocol!=='https:'||target.username||target.password)throw new Error('Invalid dashboard URL');
      $('online').href=target.href;
      $('online').hidden=false;
      $('connection').textContent='手機可從這裡開啟登入版，授權後即可讀取私人聯盟。';
    } catch {
      $('connection').textContent='此頁可查看範例。部署 Yahoo 登入服務並填入 dashboard-config.json 後，就能從這裡開啟登入版。';
    }
    return;
  }
  try{
    const status=await request('/api/status');
    $('demo').hidden=status.connected;
    $('login').hidden=!status.configured;
    $('connection').textContent=status.connected?'Yahoo 已授權。':status.configured?'使用 Yahoo 帳號授權以讀取聯盟。':'目前可看範例。設定 Yahoo API 後即可連結正式聯盟。';
    if(status.connected){
      const leagues=await request('/api/leagues');
      if(!leagues.length){$('connection').textContent='Yahoo 帳號下查不到 NBA Fantasy 聯盟。';return;}
      options($('league'),leagues,'id','name');await load();
    }
  }catch(error){$('demo').hidden=false;$('connection').textContent='目前無法連到本機服務，可先查看範例。'; $('refresh').hidden=true;}
}
start();
