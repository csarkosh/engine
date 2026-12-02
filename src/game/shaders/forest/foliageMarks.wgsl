  {
    let fMr=fAt-material.marksInfo.xy;
    let fMo=max(abs(fMr.x),abs(fMr.y));
    if(fMo<material.marksInfo.z){
      let fMk=textureSampleLevel(groundMarks,groundMarksSmp,fAt*material.marksInfo.w,0.0).rg*(1.0-smoothstep(0.9*material.marksInfo.z,material.marksInfo.z,fMo));
      let fDown=max(${pressDown}*fMk.r,${tornDown}*fMk.g);
      if(fDown>0.004){
        let fTop=position.y*fScale;
        let fWay=normalize(vec2<f32>(fClump-0.5,fract(fClump*7.31+0.37)-0.5)+vec2<f32>(1.0e-3,0.0));
        let fLay=fWay*(fTop*${pressLay}*fMk.r*(1.0-fMk.g));
        w=vec3<f32>(w.x+fLay.x,w.y-fTop*fDown,w.z+fLay.y);
      }
    }
  }
