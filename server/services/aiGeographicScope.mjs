import {validPegelBbox} from "./regionalPegelScope.mjs";
// The AI area is independent of RAG, map filters and the hydro acquisition area.
export const validAiBbox = validPegelBbox;
export function resolveAiBbox(incident, weather) {
  return validAiBbox(incident) ? [...incident] : validAiBbox(weather) ? [...weather] : null;
}
export function inAiBbox(p, b) {
  return validAiBbox(b) && Number.isFinite(p?.lat) && Number.isFinite(p?.lon) &&
    p.lon >= b[0] && p.lon <= b[2] && p.lat >= b[1] && p.lat <= b[3];
}

// Exact polygon/rectangle intersection, including holes and multipolygons.
// Warning regions are not just the coordinate of their municipal centre.
export function geometryIntersectsAiBbox(geometry,bbox){
  if(!validAiBbox(bbox)||!geometry)return false;
  const [w,s,e,n]=bbox;
  const point=p=>Array.isArray(p)&&Number.isFinite(p[0])&&Number.isFinite(p[1]);
  const inside=p=>point(p)&&p[0]>=w&&p[0]<=e&&p[1]>=s&&p[1]<=n;
  if(geometry.type==="Point")return inside(geometry.coordinates);
  const polygons=geometry.type==="Polygon"?[geometry.coordinates]:geometry.type==="MultiPolygon"?geometry.coordinates:[];
  const corners=[[w,s],[e,s],[e,n],[w,n]];
  const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  const between=(a,b,c)=>c[0]>=Math.min(a[0],b[0])&&c[0]<=Math.max(a[0],b[0])&&c[1]>=Math.min(a[1],b[1])&&c[1]<=Math.max(a[1],b[1]);
  const intersects=(a,b,c,d)=>{
    const x=cross(a,b,c),y=cross(a,b,d),u=cross(c,d,a),v=cross(c,d,b);
    return (x===0&&between(a,b,c))||(y===0&&between(a,b,d))||(u===0&&between(c,d,a))||(v===0&&between(c,d,b))||
      ((x>0)!==(y>0)&&(u>0)!==(v>0));
  };
  const ringContains=(p,ring)=>{
    let inside=false;
    for(let i=0,j=ring.length-1;i<ring.length;j=i++){
      const a=ring[i],b=ring[j];
      if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])inside=!inside;
    }
    return inside;
  };
  return Array.isArray(polygons)&&polygons.some(poly=>{
    if(!Array.isArray(poly)||!poly.length||poly.some(r=>!Array.isArray(r)||r.length<4||!r.every(point)))return false;
    for(const ring of poly){
      if(ring.some(inside))return true;
      for(let i=0;i<ring.length;i++){
        const a=ring[i],b=ring[(i+1)%ring.length];
        if(corners.some((c,j)=>intersects(a,b,c,corners[(j+1)%4])))return true;
      }
    }
    return corners.some(p=>ringContains(p,poly[0])&&!poly.slice(1).some(r=>ringContains(p,r)));
  });
}
