// Express 4 does not forward rejected promises automatically.
export const asyncRoute = handler => (req,res,next) =>
  Promise.resolve().then(()=>handler(req,res,next)).catch(next);

// Scope to a single app/router; preserve ordinary handlers, settings getters and error middleware.
export function protectAsyncHandlers(router) {
  const wrap = h => Array.isArray(h) ? h.map(wrap) :
    typeof h==="function" && h.constructor?.name==="AsyncFunction" && h.length<4 ? asyncRoute(h) : h;
  for(const name of ["get","post","put","patch","delete","options","head","all","use"]){
    const original=router[name];
    if(typeof original!=="function")continue;
    router[name]=function(...args){return original.apply(this,args.map(wrap));};
  }
  return router;
}
