  let rP11=length(vec3<f32>(scene.viewProjection[0][1],scene.viewProjection[1][1],scene.viewProjection[2][1]));
  let rThinW=max(rWidth,${minPixels}*2.0*rDist/(rP11*u.fadeRows));
  let rThin=rWidth/rThinW;
