    let fTop=position.y*fScale;
    for(var i:i32=0;i<${pushers};i++){
      let p=bitcast<vec4<f32>>(material.foliagePushers[i]);
      if(p.z>0.0){
        let d=fAt-p.xy;
        let l=max(length(d),1.0e-3);
        let t=1.0-clamp(l/p.z,0.0,1.0);
        let k=t*t;
        let fPush=(d/l)*(p.w*fH2*k);
        w=vec3<f32>(w.x+fPush.x,w.y-fTop*${pusherDown}*k,w.z+fPush.y);
      }
    }
