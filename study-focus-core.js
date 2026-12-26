(function(r,f){if(typeof module==='object')module.exports=f();else r.StudyFocus=f()})(globalThis,()=>{'use strict';
const day=t=>new Date(t+32400000).toISOString().slice(0,10);
// 島づくり（城下町）：集中した1分＝材料1つ。タイマーが終わると、ためた材料で建物が組み上がる。
// 合計750分＝1日25分ずつで約1か月（30日）で完成するペース。
const BUILDINGS=[
 {name:'民家',icon:'🏠',cost:10},
 {name:'井戸',icon:'⛲',cost:20},
 {name:'茶屋',icon:'🍵',cost:30},
 {name:'書店',icon:'📚',cost:40},
 {name:'神社',icon:'⛩️',cost:60},
 {name:'道場',icon:'🥋',cost:80},
 {name:'市場',icon:'🏪',cost:100},
 {name:'五重塔',icon:'🛕',cost:120},
 {name:'城下の櫓',icon:'🏰',cost:140},
 {name:'天守閣',icon:'🏯',cost:150},
];
const initialIsland=()=>({materials:0,built:0});
function ensureIsland(s){if(!s.island)s.island=initialIsland();return s.island;}
const initial=()=>({version:1,duration:1500000,remaining:1500000,startedAt:null,segments:[],todos:[],sound:false,island:initialIsland()});
function validate(s){if(!s||s.version!==1||!Number.isInteger(s.duration)||s.duration<60000||s.duration>10800000||!Number.isFinite(s.remaining)||s.remaining<0||s.remaining>s.duration||!(s.startedAt===null||Number.isFinite(s.startedAt))||!Array.isArray(s.segments)||!Array.isArray(s.todos)||s.todos.length>30||s.todos.some(t=>!t||typeof t.id!=='string'||typeof t.text!=='string'||t.text.length>120||typeof t.done!=='boolean')||s.segments.some(x=>!x||typeof x.id!=='string'||!Number.isFinite(x.start)||!Number.isFinite(x.end)||x.end<x.start||x.end-x.start>10800000))throw Error('保存データの形式を確認できません。');if(s.island===undefined)s.island=initialIsland();else if(!s.island||typeof s.island!=='object'||!Number.isInteger(s.island.materials)||s.island.materials<0||!Number.isInteger(s.island.built)||s.island.built<0||s.island.built>BUILDINGS.length)throw Error('保存データの形式を確認できません。');return s;}
const remaining=(s,t)=>s.startedAt===null?s.remaining:Math.max(0,s.remaining-Math.max(0,t-s.startedAt));
function settle(s,t){if(s.startedAt===null)return;const end=Math.max(s.startedAt,Math.min(t,s.startedAt+s.remaining));if(end>s.startedAt){s.segments.push({id:String(s.startedAt),start:s.startedAt,end});const mins=Math.floor((end-s.startedAt)/60000);if(mins>0)ensureIsland(s).materials+=mins;}s.remaining-=end-s.startedAt;s.startedAt=null;}
function build(s){const isl=ensureIsland(s);while(isl.built<BUILDINGS.length&&isl.materials>=BUILDINGS[isl.built].cost){isl.materials-=BUILDINGS[isl.built].cost;isl.built++;}return isl.built;}
function today(s,t){const midnight=Date.parse(day(t)+'T00:00:00+09:00'),seen=new Set();let n=0;for(const x of s.segments){if(seen.has(x.id))continue;seen.add(x.id);n+=Math.max(0,Math.min(x.end,t,midnight+86400000)-Math.max(x.start,midnight));}if(s.startedAt!==null)n+=Math.max(0,Math.min(t,s.startedAt+s.remaining,midnight+86400000)-Math.max(s.startedAt,midnight));return n;}
function dayTotals(s){const m={};for(const x of s.segments){let a=x.start;const b=x.end;while(a<b){const d=day(a),next=Date.parse(d+'T00:00:00+09:00')+86400000,c=Math.min(b,next);m[d]=(m[d]||0)+(c-a);a=c;}}return m;}
// 続けた日数：1日5分以上集中した日が続いた日数。今日まだ5分未満なら昨日までで数える。
function streak(s,t){const m=dayTotals(s);let d=day(t);if((m[d]||0)<300000)d=day(Date.parse(d+'T00:00:00+09:00')-1);let n=0;while((m[d]||0)>=300000){n++;d=day(Date.parse(d+'T00:00:00+09:00')-1);}return n;}
function act(s,type,v,t=Date.now()){validate(s);if(s.startedAt!==null&&remaining(s,t)===0){settle(s,t);build(s);}switch(type){case'start':if(s.startedAt===null&&s.remaining>0)s.startedAt=t;break;case'pause':settle(s,t);break;case'reset':settle(s,t);s.remaining=s.duration;break;case'duration':if(s.startedAt!==null)throw Error('一時停止してから時間を変更してください。');if(!Number.isInteger(v)||v<1||v>180)throw Error('1〜180分の整数で入力してください。');s.duration=s.remaining=v*60000;break;case'add':v=String(v).trim();if(!v||v.length>120||s.todos.length>=30)throw Error('1〜120文字、30件までで入力してください。');s.todos.push({id:String(t)+Math.random(),text:v,done:false});break;case'toggle':{const x=s.todos.find(x=>x.id===v);if(x)x.done=!x.done;break;}case'delete':s.todos=s.todos.filter(x=>x.id!==v);break;case'sound':s.sound=!!v;break;case'clear':return initial();case'tick':break;default:throw Error('不明な操作です。');}return s;}
function backup(s,t=Date.now()){const d=JSON.parse(JSON.stringify(validate(s)));const done=d.startedAt!==null&&remaining(d,t)===0;settle(d,t);if(done)build(d);return {format:'shikaku-dojo-focus',version:1,data:d};}
function restore(text,t=Date.now()){if(text.length>2097152)throw Error('2MB以内のファイルを選んでください。');const f=JSON.parse(text);if(f.format!=='shikaku-dojo-focus'||f.version!==1)throw Error('追加ツール用のバックアップではありません。');const s=validate(f.data);if(s.startedAt!==null||s.segments.some(x=>x.start<0||x.end>t)||new Set(s.todos.map(x=>x.id)).size!==s.todos.length)throw Error('日時や項目を確認できません。');const sorted=[...s.segments].sort((a,b)=>a.start-b.start);if(sorted.some((x,i)=>i&&sorted[i-1].end>x.start)||new Set(sorted.map(x=>x.id)).size!==sorted.length)throw Error('重複した計測履歴です。');return s;}
return {initial,validate,remaining,today,act,day,backup,restore,BUILDINGS,streak};});
