
  let sP11=length(vec3<f32>(scene.viewProjection[0][1],scene.viewProjection[1][1],scene.viewProjection[2][1]));
  let sGrow=max(1.0,${splashMinPixels}*2.0*sDist/(sP11*u.fadeRows)/mix(${splashSize0},${splashSize1},splashSeed.w));