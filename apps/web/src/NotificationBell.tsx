import {useId,useLayoutEffect,useRef,useState} from 'react';
import type {Notification} from '@ai-gateway/contracts';
import {NotificationList,useNotificationRead} from './NotificationInbox';
import {Icon} from './v2';

interface Props {
  notices:readonly Notification[];
  buttonClass:string;
  badgeClass:string;
  current:boolean;
  onViewAll:()=>void;
  onOpen:(notice:Notification)=>void;
  refresh:()=>Promise<boolean>;
}

export function NotificationBell({notices,buttonClass,badgeClass,current,onViewAll,onOpen,refresh}:Props){
  const id=useId();
  const root=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null),panel=useRef<HTMLElement>(null);
  const [open,setOpen]=useState<'hover'|'pinned'|null>(null);
  const {pending,markRead,feedback}=useNotificationRead(refresh);
  const visible=open!==null;
  const unread=notices.filter(notice=>!notice.readAt).length;
  const recent=notices.slice(-5).reverse();

  useLayoutEffect(()=>{
    const popup=panel.current,anchor=trigger.current;
    if(!visible||!popup||!anchor)return;
    const place=()=>{
      const bounds=anchor.getBoundingClientRect(),edge=12,width=Math.min(360,window.innerWidth-edge*2);
      const top=Math.max(edge,bounds.bottom);
      popup.style.left=`${Math.max(edge,Math.min(bounds.right-width,window.innerWidth-width-edge))}px`;
      popup.style.top=`${top}px`;
      popup.style.maxHeight=`${Math.max(0,window.innerHeight-top-edge)}px`;
    };
    const outside=(event:PointerEvent)=>{if(!root.current?.contains(event.target as Node))setOpen(null);};
    const escape=(event:KeyboardEvent)=>{
      if(event.key!=='Escape')return;
      setOpen(null);
      if(root.current?.contains(document.activeElement)){
        event.preventDefault();
        event.stopPropagation();
        anchor.focus();
      }
    };
    place();
    popup.showPopover?.();
    window.addEventListener('resize',place);
    window.addEventListener('scroll',place,true);
    document.addEventListener('pointerdown',outside);
    document.addEventListener('keydown',escape,true);
    return()=>{
      window.removeEventListener('resize',place);
      window.removeEventListener('scroll',place,true);
      document.removeEventListener('pointerdown',outside);
      document.removeEventListener('keydown',escape,true);
      if(typeof popup.hidePopover==='function'&&popup.matches(':popover-open'))popup.hidePopover();
    };
  },[visible]);

  return <div className="notification-bell" ref={root}
    onPointerEnter={event=>{if(event.pointerType==='mouse')setOpen(value=>value??'hover');}}
    onPointerLeave={event=>{if(event.pointerType==='mouse'&&!panel.current?.contains(document.activeElement))setOpen(value=>value==='hover'?null:value);}}
    onBlur={event=>{if(event.relatedTarget&&!event.currentTarget.contains(event.relatedTarget))setOpen(null);}}>
    <button ref={trigger} type="button" className={buttonClass} aria-current={current?'page':undefined} aria-expanded={Boolean(open)} aria-controls={open?id:undefined}
      aria-label={unread?`通知，${unread} 条未读`:'通知'} title="通知" onClick={()=>setOpen(value=>value==='pinned'?null:'pinned')}>
      <Icon name="bell" size={18}/>{unread>0&&<span className={badgeClass} aria-hidden="true">{unread>99?'99+':unread}</span>}
    </button>
    {open&&<section id={id} ref={panel} popover="manual" className="notification-preview" aria-label="通知预览">
      <div className="notification-preview-head">
        <strong>最近通知</strong>
        <button type="button" className="link-button" aria-disabled={pending!==null||!unread} onClick={()=>{if(unread)void markRead();}}>{pending!==null?'处理中…':'全部已读'}</button>
      </div>
      {feedback}
      {recent.length?<NotificationList notices={recent} onOpen={notice=>{trigger.current?.focus();setOpen(null);onOpen(notice);}}/>:<p className="secondary">还没有通知。</p>}
      <button type="button" className="link-button notification-preview-all" onClick={()=>{setOpen(null);onViewAll();}}>查看全部通知</button>
    </section>}
  </div>;
}
