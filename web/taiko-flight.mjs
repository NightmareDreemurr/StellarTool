// Adapt Taiko Web's single-player launch offset and eased cubic flight to the
// overlay's ring/destination. Keep the sprite's full size on the way to 魂.
export const noteFlightDuration=.49;
export function noteFlight(age,fromX,fromY,targetX,targetY,height,radius=height*.25){
 if(!Number.isFinite(age)||age<0||age>=noteFlightDuration)return null;
 const startX=fromX+Math.min(radius*.27,Math.max(0,targetX-fromX)*.1);
 const startY=fromY-radius*.55;
 const dx=targetX-startX,dy=startY-targetY;
 const lift=Math.max(radius*.45,dy);
 const cy1=Math.max(radius,startY-lift*3.5),cy2=Math.max(radius,targetY-lift*5);
 const u=Math.sin(age/noteFlightDuration*Math.PI/2),v=1-u;
 const a=v*v*v,b=3*v*v*u,c=3*v*u*u,d=u*u*u;
 return {
   x:a*startX+b*(startX+dx/6)+c*(targetX-dx/3)+d*targetX,
   y:a*startY+b*cy1+c*cy2+d*targetY
 };
}
