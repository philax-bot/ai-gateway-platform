import {useRef,useState,type ReactNode} from 'react';
import type {Notification} from '@ai-gateway/contracts';
import {markNotificationsRead} from './client';
import {date,Panel} from './components';
import './notification-bell.css';

const filters=[['all','全部'],['unread','未读'],['read','已读']] as const;
type InboxFilter=typeof filters[number][0];

export function useNotificationRead(refresh:()=>Promise<boolean>){
  const [pending,setPending]=useState<string|null>(null);
  const [feedback,setFeedback]=useState<{message:string;error:boolean}|null>(null);

  async function markRead(id?:string){
    if(pending!==null)return false;
    setPending(id??'');setFeedback(null);
    try{
      const count=await markNotificationsRead(refresh,id);
      setFeedback({message:id?'已标为已读。':count?`已将 ${count} 条通知标为已读。`:'当前没有未读通知。',error:false});
      return true;
    }catch(error){
      setFeedback({message:error instanceof Error?error.message:'标为已读失败，请重试。',error:true});
      return false;
    }finally{setPending(null);}
  }
  return {pending,markRead,feedback:feedback&&<p className={feedback.error?'notice danger':'secondary'} role={feedback.error?'alert':'status'}>{feedback.message}</p>};
}

export function NotificationList({notices,actions,onOpen}:{notices:readonly Notification[];actions?:(notice:Notification)=>ReactNode;onOpen:(notice:Notification)=>void}){
  return <ul className="notification-list">{notices.map(notice=><li key={notice.id} className={!notice.readAt?'notification-item is-unread':'notification-item'}>
    <div className="notification-item-heading">
      <div className="notification-item-title"><button type="button" className="link-button notification-detail-link" aria-label={`查看通知详情：${notice.title}`} onClick={()=>onOpen(notice)}><strong>{notice.title}</strong></button><span className="notification-read-state">{notice.readAt?'已读':'未读'}</span></div>
      <time dateTime={notice.createdAt}>{date(notice.createdAt)}</time>
    </div>
    <div className="notification-item-body">{notice.body&&<p>{notice.body}</p>}{actions&&<div className="inline-actions">{actions(notice)}</div>}</div>
  </li>)}</ul>;
}

export function NotificationInbox({notices,refresh,onOpen}:{notices:readonly Notification[];refresh:()=>Promise<boolean>;onOpen:(notice:Notification)=>void}){
  const [filter,setFilter]=useState<InboxFilter>('all');
  const selectedFilter=useRef<HTMLButtonElement>(null);
  const {pending,markRead,feedback}=useNotificationRead(refresh);
  const unread=notices.filter(notice=>!notice.readAt).length;
  const visible=notices.filter(notice=>filter==='all'||(filter==='unread'?!notice.readAt:!!notice.readAt)).reverse();
  const empty=filter==='unread'?'没有未读通知':filter==='read'?'还没有已读通知':'还没有站内通知';

  return <Panel title="站内通知" actions={<button type="button" className="ghost" disabled={!unread||pending!==null} onClick={()=>void markRead()}>{pending===''?'处理中…':'全部已读'}</button>}>
    <div className="section-tabs" role="group" aria-label="按读取状态筛选">{filters.map(([value,label])=><button key={value} ref={filter===value?selectedFilter:undefined} type="button" className={filter===value?'selected':''} aria-pressed={filter===value} onClick={()=>setFilter(value)}>{label}{value==='unread'&&<> <span>{unread}</span></>}</button>)}</div>
    {feedback}
    {visible.length?<NotificationList notices={visible} onOpen={onOpen} actions={notice=>!notice.readAt&&<button type="button" className="link-button" aria-label={`标为已读：${notice.title}`} disabled={pending!==null} onClick={async()=>{if(await markRead(notice.id))selectedFilter.current?.focus();}}>{pending===notice.id?'处理中…':'标为已读'}</button>}/>:<div className="empty-state"><strong>{empty}</strong>{filter==='all'&&<p>审批结果、额度变化和运行告警会显示在这里。</p>}</div>}
  </Panel>;
}
