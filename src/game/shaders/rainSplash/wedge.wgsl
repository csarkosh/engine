  let sFw=vec2<f32>(scene.viewProjection[0][3],scene.viewProjection[2][3]);
  let sAhead=sFw/max(length(sFw),0.0001);
  let sR=${splashReach}*sqrt(sH.x);
  let sA=atan2(sAhead.y,sAhead.x)+(2.0*sH.y-1.0)*${splashWedge};
  let sXZ=u.splashCam.xz+vec2<f32>(cos(sA),sin(sA))*sR;
