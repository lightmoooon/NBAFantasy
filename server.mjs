import http from 'node:http';
import { chown, mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const port = Number(process.env.PORT || 8787);
const client = process.env.YAHOO_CLIENT_ID;
const secret = process.env.YAHOO_CLIENT_SECRET;
const redirect = process.env.YAHOO_REDIRECT_URI;
const configured = Boolean(client && secret && redirect);
const bind = process.env.BIND_HOST || '127.0.0.1';
const hosted = bind === '0.0.0.0';
const origin = redirect ? new URL(redirect).origin : '';
const ownerPassword = process.env.DASHBOARD_PASSWORD;
if (bind !== '127.0.0.1' && !hosted) throw new Error('BIND_HOST must be 127.0.0.1 or 0.0.0.0.');
if (hosted && (!ownerPassword || !process.env.DATA_DIR || (redirect && !origin.startsWith('https://')))) {
  throw new Error('Hosted mode requires DASHBOARD_PASSWORD, persistent DATA_DIR and HTTPS for Yahoo callbacks.');
}
const hash = input => createHash('sha256').update(input).digest();
const ownerAuthorization = ownerPassword ? hash('Basic '+Buffer.from('owner:'+ownerPassword).toString('base64')) : null;
const directory = resolve(process.env.DATA_DIR || fileURLToPath(new URL('./',import.meta.url)));
await mkdir(directory,{recursive:true,mode:0o700});
if (process.env.DASHBOARD_DROP_ROOT === '1' && process.getuid?.() === 0) {
  await chown(directory,1000,1000);
  process.setgid(1000);
  process.setuid(1000);
}
const api = 'https://fantasysports.yahooapis.com/fantasy/v2/';
const espn = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/';
const tokenPath = join(directory,'.yahoo-token.json');
const tokenTemp = join(directory,'.yahoo-token.tmp');
const cache = new Map();
const state = new Map();
const allowedHosts = new Set(['localhost:'+port, '127.0.0.1:'+port]);
if (redirect) allowedHosts.add(new URL(redirect).host);
if (process.env.RENDER_EXTERNAL_HOSTNAME) allowedHosts.add(process.env.RENDER_EXTERNAL_HOSTNAME);
let credentials = await readFile(tokenPath, 'utf8').then(JSON.parse).catch(() => null);
const refreshPath = join(directory,'daily-refresh.json');
let dailyRefresh = await readFile(refreshPath,'utf8').then(JSON.parse).catch(()=>null);
let refreshing;
const date = () => new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Taipei', dateStyle:'short'}).format(new Date());
const merge = value => Array.isArray(value) ? Object.assign({}, ...value.filter(v => v && typeof v === 'object')) : value || {};
const entries = value => Object.entries(value || {}).filter(([k]) => /^\d+$/.test(k)).map(([,v]) => v);
function fields(value, key) {
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([name, child]) => name === key ? [child] : fields(child,key));
}
const normalize = value => String(value).normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g, '');
async function json(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(18000) });
  if (!response.ok) {
    const error = new Error('上游資料服務回傳 HTTP ' + response.status);
    error.status = response.status;
    throw error;
  }
  return response.json();
}
async function token(body) {
  const result = await json('https://api.login.yahoo.com/oauth2/get_token', {
    method:'POST',
    headers:{Authorization:'Basic '+Buffer.from(client+':'+secret).toString('base64'),'Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams(body),
  });
  const next = {access: result.access_token, refresh: result.refresh_token || credentials?.refresh, expires: Date.now() + Number(result.expires_in)*1000};
  if (!next.access || !next.refresh) throw new Error('Yahoo 未提供可續期的授權。');
  await writeFile(tokenTemp, JSON.stringify(next), {mode:0o600});
  await rename(tokenTemp,tokenPath);
  credentials=next;
}
async function yahoo(path) {
  if (!credentials) throw new Error('請先登入 Yahoo。');
  if (credentials.expires < Date.now()+60000) {
    if (!refreshing) refreshing = token({grant_type:'refresh_token', refresh_token:credentials.refresh, redirect_uri:redirect}).finally(()=>refreshing=null);
    await refreshing;
  }
  try {
    return (await json(api+path+(path.includes('?')?'&':'?')+'format=json',{headers:{Authorization:'Bearer '+credentials.access}})).fantasy_content;
  } catch (error) {
    if (error.status === 403) throw new Error('Yahoo 拒絕聯盟讀取（HTTP 403）。請確認目前的 Client ID 已獲 Yahoo 核准 Fantasy Sports Read。');
    if (error.status === 401) throw new Error('Yahoo 授權失效，請按「連結 Yahoo Fantasy」重新授權。');
    throw error;
  }
}
function player(record) {
  const p = merge(record);
  return {key:p.player_key, name:p.name?.full, nba:p.editorial_team_abbr?.toUpperCase(), positions:p.display_position || '', injury:p.status || ''};
}
async function readLeagues() {
  const data=await yahoo('users;use_login=1/games;game_codes=nba;is_available=1/leagues');
  return fields(data,'league').map(merge).filter(l=>l.league_key).map(l=>({id:l.league_key,name:l.name, season:l.season, scoring:l.scoring_type}));
}
async function pool(id,status){
  const players=[];
  for(let start=0;start<700;start+=25){
    const raw=await yahoo('league/'+id+'/players;status='+status+';start='+start+';count=25');
    const page=entries(fields(raw,'players')[0]).map(row=>player(row.player)).filter(p=>p.key);
    players.push(...page);
    if(page.length<25)break;
  }
  return players;
}
async function snapshot(id, force=false){
  const existing=cache.get(id);
  if(existing?.work) return existing.work;
  if(!force && existing?.day===date()) return existing.data;
  const work=(async()=>{
    const [league,rosters,free,waivers,transactions]=await Promise.all([
      yahoo('league/'+id+'/settings'),yahoo('league/'+id+'/teams/roster'),pool(id,'FA'),pool(id,'W'),
      yahoo('league/'+id+'/transactions;types=add,add/drop;count=25').catch(()=>null),
    ]);
    const metadata=merge(league.league);
    const settings=fields(league,'settings')[0] || {};
    const teams=fields(rosters,'team').map(raw=>{
      const team=merge(raw);
      return {key:team.team_key,name:team.name,mine:String(team.is_owned_by_current_login)==='1'||fields(merge(team.managers),'is_current_login').some(x=>String(x)==='1'),players:entries(fields(raw,'players')[0]).map(x=>player(x.player)).filter(p=>p.key)};
    }).filter(t=>t.key);
    const weights=fields(settings.stat_modifiers,'stat').map(merge);
    const categories=fields(settings.stat_categories || settings,'stat').map(merge)
      .filter(s=>s.stat_id && String(s.enabled ?? '1')==='1' && (s.display_name || s.name))
      .map(s=>({label:s.display_name||s.name, direction:s.sort_order,
        value:weights.find(w=>String(w.stat_id)===String(s.stat_id))?.value ?? s.value}));
    const activity=Object.create(null);
    for(const raw of fields(transactions,'transaction')){
      const tx=merge(raw);
      if(tx.status && tx.status!=='successful')continue;
      for(const record of fields(raw,'player')){
        const p=merge(record);
        if(fields(record,'transaction_data').some(d=>merge(d).type==='add') && p.player_key)activity[p.player_key]=(activity[p.player_key]||0)+1;
      }
    }
    const data={name:metadata.name, scoring:metadata.scoring_type, season:Number(metadata.season), teams, categories,
      pool:[...free.map(p=>({...p,status:'FA'})),...waivers.map(p=>({...p,status:'W'}))],activity,
      hasActivity:Boolean(transactions), updated:new Date().toISOString(), nextDay:date()};
    cache.set(id,{day:date(),data});return data;
  })();
  cache.set(id,{...existing,work});
  try{return await work;}catch(error){if(existing)cache.set(id,existing);else cache.delete(id);throw error;}
}
const playerIndex={date:null,rows:null,work:null};
async function nbaIndex(){
  if(playerIndex.date===date())return playerIndex.rows;
  if(!playerIndex.work)playerIndex.work=(async()=>{
    const result=await json(espn+'teams?limit=50');
    const teams=result.sports?.[0]?.leagues?.[0]?.teams||[];
    const rows=[];
    for(let i=0;i<teams.length;i+=5){
      const group=await Promise.allSettled(teams.slice(i,i+5).map(({team})=>json(espn+'teams/'+team.id+'/roster').then(roster=>fields(roster,'athletes').flat().flatMap(a=>a.items||[a]).filter(a=>a.id&&a.fullName).map(a=>({id:a.id,name:a.fullName,nba:team.abbreviation})))));
      rows.push(...group.flatMap(r=>r.status==='fulfilled'?r.value:[]));
    }
    if(teams.length && rows.length<teams.length*8)throw new Error('ESPN 陣容資料不完整，請稍後再試。');
    playerIndex.date=date();playerIndex.rows=rows;return rows;
  })().finally(()=>playerIndex.work=null);
  return playerIndex.work;
}
const logs=new Map();
async function gamelog(person, team, season){
  const year=season&&season>=2000&&season<=2100?season+1:0;
  const key=normalize(person)+':'+team+':'+year;
  if(logs.has(key)&&logs.get(key).day===date())return logs.get(key).data;
  const matches=(await nbaIndex()).filter(a=>normalize(a.name)===normalize(person));
  const p=matches.find(a=>a.nba===team)||(matches.length===1?matches[0]:null);
  if(!p)throw new Error('ESPN 找不到唯一同名球員。');
  const base='https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/athletes/'+p.id+'/gamelog';
  const d=await json(base+(year?'?season='+year:''));
  const keys=d.labels?.length?d.labels:d.names||[];
  const groups=d.seasonTypes||[];
  const regular=groups.filter(s=>Number(s.type??s.id)===2||/regular season/i.test(s.displayName||s.name||''));
  const eventRows=(regular.length?regular:groups.filter(s=>!/(preseason|postseason|all.star|playoff)/i.test(s.displayName||s.name||''))).flatMap(s=>(s.categories||[]).flatMap(c=>c.events||[]));
  const games=eventRows.map(row=>{
    const event=d.events?.[row.eventId]||{};
    return {id:String(row.eventId),date:event.gameDate||event.date, opponent:event.opponent?.abbreviation||event.opponent?.displayName||'', stats:Object.fromEntries(keys.map((label,i)=>[label,row.stats?.[i]]))};
  }).filter(row=>row.date&&Object.values(row.stats).some(v=>v!==undefined && v!==null))
    .sort((a,b)=>new Date(b.date)-new Date(a.date)).filter((r,i,all)=>all.findIndex(x=>x.id===r.id)===i).slice(0,8);
  const data={games,url:'https://www.espn.com/nba/player/gamelog/_/id/'+p.id};
  logs.set(key,{day:date(),data});return data;
}
async function authenticateRequest(req,res,url){
  if(!configured){res.writeHead(503);res.end('請先設定 Yahoo API 環境變數。');return;}
  if(url.pathname==='/login'){
    for(const [key,expiry] of state)if(expiry<Date.now())state.delete(key);
    const nonce=randomBytes(24).toString('hex');state.set(nonce,Date.now()+600000);
    const target=new URL('https://api.login.yahoo.com/oauth2/request_auth');
    target.search=new URLSearchParams({client_id:client, redirect_uri:redirect,response_type:'code',state:nonce,scope:'fspt-r'});
    res.writeHead(302,{Location:target.href,'Set-Cookie':'oauth='+nonce+'; HttpOnly; SameSite=Lax; Path=/; Max-Age=600'+(redirect.startsWith('https:')?'; Secure':'')});res.end();return;
  }
  const nonce=url.searchParams.get('state');
  const cookie=(req.headers.cookie||'').split('; ').find(x=>x.startsWith('oauth='))?.slice(6);
  if(!nonce||cookie!==nonce||Date.now()>(state.get(nonce)||0)||!url.searchParams.get('code')){res.writeHead(400);res.end('授權未完成或已逾時，請回首頁重試。');return;}
  state.delete(nonce);
  await token({grant_type:'authorization_code', code:url.searchParams.get('code'), redirect_uri:redirect});
  cache.clear();dailyRefresh=null;
  await writeFile(refreshPath,'null',{mode:0o600});
  res.writeHead(302,{Location:'/', 'Set-Cookie':'oauth=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0'});res.end();
}
const html=await readFile(new URL('./index.html',import.meta.url));
const script=await readFile(new URL('./app.js',import.meta.url));
const reply=(res,status,data,type='application/json; charset=utf-8')=>{res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});res.end(type.startsWith('application/json')?JSON.stringify(data):data);};
const ips=['127.0.0.1','::ffff:127.0.0.1','::1'];
http.createServer(async(req,res)=>{
  try{
    if(req.method==='GET' && req.url==='/healthz')return reply(res,200,{ok:true});
    if(!hosted && !ips.includes(req.socket.remoteAddress))return reply(res,403,{error:'只接受本機連線。'});
    if(!allowedHosts.has(req.headers.host))return reply(res,403,{error:'不接受這個主機名稱。'});
    if (ownerAuthorization && !timingSafeEqual(hash(req.headers.authorization||''),ownerAuthorization)) {
      res.writeHead(401,{'WWW-Authenticate':'Basic realm="NBA Fantasy Dashboard", charset="UTF-8"','Cache-Control':'no-store'});
      res.end('Dashboard password required.');return;
    }
    if(req.method!=='GET')return reply(res,405,{error:'不支援此操作。'});
    const url=new URL(req.url,'http://localhost');
    if(url.pathname==='/')return reply(res,200,html,'text/html; charset=utf-8');
    if(url.pathname==='/app.js')return reply(res,200,script,'text/javascript; charset=utf-8');
    if(['/login','/callback'].includes(url.pathname))return await authenticateRequest(req,res,url);
    if(url.pathname==='/api/status')return reply(res,200,{configured,connected:Boolean(credentials)});
    if(url.pathname==='/api/leagues')return reply(res,200,await readLeagues());
    const id=url.searchParams.get('id')||'';
    if(url.pathname==='/api/league' && /^\d+\.l\.\d+$/.test(id)){
      const data=await snapshot(id,url.searchParams.has('refresh'));
      const completed=dailyRefresh?.leagues?.[id];
      return reply(res,200,{...data,dailyUpdated:completed?.updated||null});
    }
    if(url.pathname==='/api/log' && credentials)return reply(res,200,await gamelog((url.searchParams.get('name')||'').slice(0,100),url.searchParams.get('team'),Number(url.searchParams.get('season'))));
    return reply(res,404,{error:'找不到資料。'});
  }catch(error){reply(res,502,{error:error.message});}
}).listen(port,bind,()=>console.log('NBA Fantasy Dashboard '+(hosted?origin:'http://localhost:'+port)));
let dailyInProgress=false;
async function updateDaily(){
  const local=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Taipei',hour:'2-digit',hourCycle:'h23'}).format(new Date());
  const day=date();
  if(Number(local)<21||dailyRefresh?.day===day||dailyInProgress||!credentials||!configured)return;
  dailyInProgress=true;
  try {
    const leagues=await readLeagues();
    if(!leagues.length)return;
    const snapshots=await Promise.all(leagues.map(l=>snapshot(l.id,true)));
    const record={day,leagues:Object.fromEntries(leagues.map((l,i)=>[l.id,{updated:snapshots[i].updated}]))};
    const temp=join(directory,'daily-refresh.tmp');
    await writeFile(temp,JSON.stringify(record),{mode:0o600});
    await rename(temp,refreshPath);
    dailyRefresh=record;
    console.log('Daily Yahoo free-agent refresh completed for '+leagues.length+' league(s) on '+day+' Asia/Taipei.');
  } catch(error) {
    console.warn('Daily Yahoo refresh will retry: '+error.message);
  } finally {
    dailyInProgress=false;
  }
}
setInterval(updateDaily,300000).unref();
void updateDaily();

