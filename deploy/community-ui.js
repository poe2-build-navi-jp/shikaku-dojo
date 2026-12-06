(function(){
  'use strict';
  const C=window.CommunityCore;
  const q=id=>document.getElementById(id);
  if(!C||!q('post-form'))return;
  const API='/api/community';
  const state={ready:false,csrf:'',nickname:'',sessionBusy:false,profileBusy:false,feedSeq:0,feedCursor:null,feedBusy:false,feedIds:new Set(),threadSeq:0,threadId:null,threadCursor:null,threadBusy:false,replyIds:new Set(),pending:null,publishing:false,reportId:null,reportBusy:false,mineBusy:false};
  function status(id,message,error=false){const el=q(id);el.textContent=message;el.dataset.error=String(error)}
  function el(tag,text,cls){const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(cls)node.className=cls;return node}
  function button(text,handler,cls=''){const node=el('button',text,cls);node.type='button';node.addEventListener('click',handler);return node}
  function setReady(ready){state.ready=ready;document.querySelectorAll('[data-needs-service]').forEach(node=>{node.disabled=!ready});q('retry-session').hidden=ready}
  async function api(params,body){
    const url=API+(params?'?'+new URLSearchParams(params).toString():'');
    const options={method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json'}};
    if(body){options.headers['Content-Type']='application/json';options.headers['X-Community-CSRF']=state.csrf;options.body=JSON.stringify(body)}
    let response,data;const controller=new AbortController();options.signal=controller.signal;const timeout=setTimeout(()=>controller.abort(),20000);
    try{response=await fetch(url,options);data=await response.json()}catch{throw Error('接続できませんでした。入力内容を残しています。時間をおいて再試行してください。')}finally{clearTimeout(timeout)}
    if(!response.ok||!data||data.ok===false||data.error){const error=Error(typeof data?.error==='string'?data.error:'共有機能を利用できません。時間をおいて再試行してください。');error.status=response.status;throw error}
    return data;
  }
  async function session(){
    if(state.sessionBusy)return;state.sessionBusy=true;q('retry-session').disabled=true;
    try{const data=await api({action:'session'});if(!data.ready||typeof data.csrf!=='string')throw Error('公開機能の準備ができていません。時間をおいて再確認してください。');state.csrf=data.csrf;state.nickname=data.nickname||'';q('nickname').value=state.nickname;setReady(true);status('connection-status','公開相談室に接続しました。投稿・返信は確認後すぐに公開されます。')}
    catch(error){setReady(false);status('connection-status',error.message,true)}
    finally{state.sessionBusy=false;q('retry-session').disabled=false}
  }
  function tags(record){const wrap=el('div',undefined,'community-tags');if(C.categories[record.category])wrap.append(el('span',C.categories[record.category]));if(C.qualifications[record.qualification])wrap.append(el('span',C.qualifications[record.qualification]));return wrap}
  function card(record,{compact=false,actions=true}={}){
    const article=el('article',undefined,'community-post');article.dataset.id=record.id;
    if(record.deleted){article.append(el('p','この投稿・返信は削除されています。','small'));return article}
    if(!record.parentId)article.append(tags(record));
    if(record.title){const title=el('h3');if(compact){const link=el('a',record.title);link.href='#thread='+record.id;title.append(link)}else title.textContent=record.title;article.append(title)}
    article.append(el('p',String(record.nickname||'')+' ・ '+C.dateLabel(record.createdAt)+(record.isMine?' ・ 自分の投稿':''),'community-meta'));
    const message=String(record.message||'');article.append(el('p',compact&&C.textLength(message)>160?[...message].slice(0,160).join('')+'…':message,'community-body'));
    if(actions){const row=el('div',undefined,'community-actions');if(compact){const link=el('a',record.parentId?'元の相談を見る':'相談・返信を読む');link.href='#thread='+(record.parentId||record.id);row.append(link)}
      row.append(button('通報',()=>openReport(record.id)));
      if(record.isMine)row.append(button('削除',event=>remove(record,event.currentTarget),'community-delete'));
      article.append(row)}
    return article;
  }
  async function feed(append=false){
    if(append&&(!state.feedCursor||state.feedBusy))return;
    const seq=++state.feedSeq;state.feedBusy=true;q('feed-more').disabled=true;status('feed-status','読み込み中…');if(!append){state.feedCursor=null;q('feed-more').hidden=true;q('feed-list').replaceChildren();state.feedIds.clear()}
    const params={action:'feed'};for(const [key,id] of [['qualification','feed-qualification'],['category','feed-category']])if(q(id).value)params[key]=q(id).value;
    if(append)params.cursor=state.feedCursor;
    try{const data=await api(params);if(seq!==state.feedSeq)return;if(!Array.isArray(data.posts))throw Error('一覧を読み込めませんでした。');if(!append){q('feed-list').replaceChildren();state.feedIds.clear()}
      for(const record of data.posts){if(!C.idPattern.test(record.id)||state.feedIds.has(record.id))continue;state.feedIds.add(record.id);q('feed-list').append(card(record,{compact:true}))}
      state.feedCursor=typeof data.nextCursor==='string'&&data.nextCursor?data.nextCursor:null;q('feed-more').hidden=!state.feedCursor;
      status('feed-status',state.feedIds.size?'新しい投稿から表示しています。':state.feedCursor?'この範囲には表示できる投稿がありません。「続きを読み込む」で先を確認できます。':'まだ投稿はありません。最初の話題を投稿してみませんか。');
    }catch(error){if(seq===state.feedSeq)status('feed-status',error.message,true)}
    finally{if(seq===state.feedSeq){state.feedBusy=false;q('feed-more').disabled=false}}
  }
  async function thread(id,append=false){
    if(append&&(!state.threadCursor||state.threadBusy))return;
    const changed=state.threadId!==id;const seq=++state.threadSeq;state.threadId=id;state.threadBusy=true;q('thread-panel').hidden=false;q('reply-more').disabled=true;status('thread-status','読み込み中…');
    if(!append){q('thread-post').replaceChildren();q('reply-list').replaceChildren();state.replyIds.clear();state.threadCursor=null;q('reply-more').hidden=true;if(changed)q('reply-message').value='';q('reply-form').hidden=true;status('reply-status','')}
    const params={action:'thread',id};if(append)params.cursor=state.threadCursor;
    try{const data=await api(params);if(seq!==state.threadSeq||state.threadId!==id)return;if(!data.post||!Array.isArray(data.replies))throw Error('相談を読み込めませんでした。');q('thread-post').replaceChildren(card(data.post));
      for(const reply of data.replies){if(!C.idPattern.test(reply.id)||state.replyIds.has(reply.id))continue;state.replyIds.add(reply.id);q('reply-list').append(card(reply))}
      state.threadCursor=typeof data.nextCursor==='string'&&data.nextCursor?data.nextCursor:null;q('reply-more').hidden=!state.threadCursor;q('reply-form').hidden=false;status('thread-status',state.replyIds.size?'':state.threadCursor?'この範囲には表示できる返信がありません。続きも確認できます。':'まだ返信はありません。学習のヒントや応援を届けてみましょう。');
      if(!append){q('thread-panel').scrollIntoView({behavior:'smooth',block:'start'});q('thread-heading').focus({preventScroll:true})}
    }catch(error){if(seq===state.threadSeq){status('thread-status',error.message,true);if(error.status===404||error.status===410){q('reply-form').hidden=true;q('reply-more').hidden=true;q('thread-post').replaceChildren();q('reply-list').replaceChildren()}}}
    finally{if(seq===state.threadSeq){state.threadBusy=false;q('reply-more').disabled=false}}
  }
  function route(){const id=C.readThread(location.hash);if(id){if(id!==state.threadId)thread(id)}else{state.threadSeq++;state.threadId=null;q('thread-panel').hidden=true;q('reply-form').hidden=true}}
  function preview(draft){
    if(!state.ready){status(draft.op==='reply'?'reply-status':'post-status','接続を再確認してからお試しください。',true);return}
    if(!state.nickname){status(draft.op==='reply'?'reply-status':'post-status','先に公開ニックネームを保存してください。',true);q('nickname').focus();return}
    const error=C.validateDraft(draft);if(error){status(draft.op==='reply'?'reply-status':'post-status',error,true);return}
    state.pending={...draft,id:crypto.randomUUID(),consent:true};q('public-consent').checked=false;q('publish').disabled=true;status('publish-status','');
    q('publish-title').textContent=draft.op==='reply'?'この返信を公開します':'この相談を公開します';q('publish-preview').replaceChildren(card({...draft,nickname:state.nickname,createdAt:new Date().toISOString()},{actions:false}));q('publish-dialog').showModal();
  }
  function cancelPublish(event){if(state.publishing){event?.preventDefault();return}state.pending=null;q('publish-dialog').close();q('public-consent').checked=false}
  async function publish(){
    if(state.publishing||!state.pending||!q('public-consent').checked)return;
    state.publishing=true;q('publish').disabled=true;q('cancel-publish').disabled=true;q('public-consent').disabled=true;status('publish-status','公開しています。画面を閉じずにお待ちください。');const pending=state.pending;
    try{const data=await api(null,pending);const record=pending.op==='reply'?data.reply:data.post;if(!record||!C.idPattern.test(record.id))throw Error('送信結果を確認できません。もう一度同じ内容で再試行してください。');C.rememberId(localStorage,record.id);state.pending=null;q('publish-dialog').close();q('public-consent').checked=false;
      if(pending.op==='post'){q('title').value='';q('message').value='';status('post-status','公開しました。');const id=record.id;if(C.readThread(location.hash)===id)thread(id);else location.hash='thread='+id;feed()}
      else{q('reply-message').value='';status('reply-status','返信を公開しました。');if(state.threadId===pending.parentId)thread(pending.parentId)}
    }catch(error){status('publish-status',error.message,true)}
    finally{state.publishing=false;q('cancel-publish').disabled=false;q('public-consent').disabled=false;q('publish').disabled=!state.pending||!q('public-consent').checked}
  }
  function openReport(id){if(!state.ready){status('connection-status','通報するには接続を再確認してください。',true);return}state.reportId=id;status('report-status','');q('report-reason').value='personal';q('report-dialog').showModal()}
  function cancelReport(event){if(state.reportBusy){event?.preventDefault();return}state.reportId=null;q('report-dialog').close()}
  async function report(){if(state.reportBusy||!state.reportId)return;state.reportBusy=true;q('send-report').disabled=true;q('cancel-report').disabled=true;try{await api(null,{op:'report',id:state.reportId,reason:q('report-reason').value});state.reportId=null;status('report-status','通報を受け付けました。理由は公開されません。');q('cancel-report').textContent='閉じる'}catch(error){status('report-status',error.message,true)}finally{state.reportBusy=false;q('send-report').disabled=!state.reportId;q('cancel-report').disabled=false}}
  async function remove(record,node){if(!state.ready||node.disabled)return;if(!window.confirm(record.parentId?'この返信を削除しますか？削除は取り消せません。':'この相談を削除しますか？この相談への返信も公開されなくなります。削除は取り消せません。'))return;node.disabled=true;
    try{await api(null,{op:'remove',id:record.id});document.querySelectorAll('[data-id]').forEach(item=>{if(item.dataset.id===record.id)item.replaceChildren(el('p','この投稿・返信は削除されています。','small'))});if(state.threadId===record.id){state.threadSeq++;q('thread-post').replaceChildren();q('reply-list').replaceChildren();q('reply-form').hidden=true;q('reply-more').hidden=true;status('thread-status','この相談は削除されています。')}else if(record.parentId&&state.threadId===record.parentId)thread(record.parentId);feed()}
    catch(error){status('connection-status',error.message,true);node.disabled=false}
  }
  q('nickname-form').addEventListener('submit',async event=>{event.preventDefault();if(!state.ready||state.profileBusy)return;state.profileBusy=true;const submit=q('nickname-form').querySelector('button');submit.disabled=true;try{const data=await api(null,{op:'profile',nickname:q('nickname').value});state.nickname=data.nickname;q('nickname').value=state.nickname;status('profile-status','ニックネームを保存しました。次の投稿・返信から使います。')}catch(error){status('profile-status',error.message,true)}finally{state.profileBusy=false;submit.disabled=!state.ready}});
  q('post-form').addEventListener('submit',event=>{event.preventDefault();if(state.pending||state.publishing)return;preview({op:'post',qualification:q('qualification').value,category:q('category').value,title:q('title').value,message:q('message').value})});
  q('reply-form').addEventListener('submit',event=>{event.preventDefault();if(state.pending||state.publishing||!state.threadId)return;preview({op:'reply',parentId:state.threadId,message:q('reply-message').value})});
  q('public-consent').addEventListener('change',()=>{q('publish').disabled=state.publishing||!q('public-consent').checked});q('publish').addEventListener('click',publish);q('cancel-publish').addEventListener('click',cancelPublish);q('publish-dialog').addEventListener('cancel',cancelPublish);
  q('send-report').addEventListener('click',report);q('cancel-report').addEventListener('click',cancelReport);q('report-dialog').addEventListener('cancel',cancelReport);q('report-dialog').addEventListener('close',()=>{q('send-report').disabled=false;q('cancel-report').textContent='やめる'});
  q('refresh-feed').addEventListener('click',()=>feed());for(const id of ['feed-category','feed-qualification'])q(id).addEventListener('change',()=>feed());q('feed-more').addEventListener('click',()=>feed(true));q('reply-more').addEventListener('click',()=>thread(state.threadId,true));q('retry-session').addEventListener('click',session);
  q('load-mine').addEventListener('click',async()=>{if(!state.ready||state.mineBusy)return;state.mineBusy=true;q('load-mine').disabled=true;status('mine-status','読み込み中…');try{const data=await api(null,{op:'mine',ids:C.rememberedIds(localStorage)});if(!Array.isArray(data.posts))throw Error('自分の投稿を読み込めませんでした。');q('mine-list').replaceChildren(...data.posts.map(record=>card(record,{compact:true})));status('mine-status',data.posts.length?'':'このブラウザに参照情報のある投稿・返信はありません。')}catch(error){status('mine-status',error.message,true)}finally{state.mineBusy=false;q('load-mine').disabled=!state.ready}});
  window.addEventListener('hashchange',route);session();feed();route();
})();
