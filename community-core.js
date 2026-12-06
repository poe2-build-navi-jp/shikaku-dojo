(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.CommunityCore=factory()})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const categories=Object.freeze({worry:'悩み相談',question:'質問',report:'勉強報告'});
  const qualifications=Object.freeze({takken:'宅建',shihoshoshi:'司法書士',other:'その他'});
  const idPattern=/^\d{8}-[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const textLength=value=>[...String(value)].length;
  function validateDraft(value){
    if(!value||!['post','reply'].includes(value.op))return '投稿内容を確認してください。';
    if(typeof value.message!=='string'||!value.message.trim()||textLength(value.message)>(value.op==='reply'?1000:2000))return value.op==='reply'?'返信は1〜1000文字で入力してください。':'本文は1〜2000文字で入力してください。';
    if(value.op==='post'&&(!Object.hasOwn(categories,value.category)||!Object.hasOwn(qualifications,value.qualification)||typeof value.title!=='string'||!value.title.trim()||textLength(value.title)>80))return '種類・資格を選び、タイトルを1〜80文字で入力してください。';
    if(value.op==='reply'&&!idPattern.test(value.parentId||''))return '返信する相談を開き直してください。';
    return '';
  }
  function readThread(hash){const match=/^#thread=([^&]+)$/.exec(hash||'');return match&&idPattern.test(match[1])?match[1]:null}
  function dateLabel(value){const d=new Date(value);return Number.isFinite(d.getTime())?new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',dateStyle:'medium',timeStyle:'short'}).format(d)+'（日本時間）':''}
  function rememberId(storage,id){try{let ids=JSON.parse(storage.getItem('shikaku-dojo.community.mine.v1')||'[]');if(!Array.isArray(ids))ids=[];storage.setItem('shikaku-dojo.community.mine.v1',JSON.stringify([id,...ids.filter(x=>x!==id&&idPattern.test(x))].slice(0,100)))}catch{}}
  function rememberedIds(storage){try{const ids=JSON.parse(storage.getItem('shikaku-dojo.community.mine.v1')||'[]');return Array.isArray(ids)?ids.filter(x=>idPattern.test(x)).slice(0,100):[]}catch{return []}}
  return {categories,qualifications,idPattern,textLength,validateDraft,readThread,dateLabel,rememberId,rememberedIds};
});
