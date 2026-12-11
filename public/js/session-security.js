let epoch=0,uid=null,controllers=new Set();
export function sessionSnapshot(){return {epoch,uid};}
export function sessionCurrent(s){return !!s&&s.epoch===epoch&&s.uid===uid;}
export function changeSession(next){if(uid===next)return false;uid=next;epoch++;for(const c of controllers)c.abort();controllers.clear();return true;}
export function scopedController(){const controller=new AbortController();controllers.add(controller);return {controller,release:()=>controllers.delete(controller)};}
export function assertSession(s){if(!sessionCurrent(s))throw new Error('Session changed. Please reopen your workspace.');}
