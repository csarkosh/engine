
var rSkyCol=environmentRadiance;
{
  let rRay=reflect(-V,N);
  let rH=max(length(rRay.xz),1.0e-4);
  let rRayDir=rRay.xz/rH;
  var rAcrossK=rRayDir.x*(-rTan.y)+rRayDir.y*rTan.x;
  let rSideSign=select(-1.0,1.0,rAcrossK>=0.0);
  rAcrossK=max(abs(rAcrossK),0.05);
  var rBankTop=0.0;
  var rToBank=0.0;
  var rTree=RIVER_TREE_RIVER;
  if(input.vRG.z>0.5){
    rBankTop=input.vRD.y+input.vRD.z;
    rToBank=max(rBankTop-rSideSign*input.vRA.y,0.5);
  }else{
    rTree=RIVER_TREE_ESTUARY;
    rBankTop=select(input.vRB.y+input.vRB.z,input.vRC.y+input.vRC.z,input.vRC.w>0.0);
    rToBank=max(rBankTop-rSideSign*input.vRA.x,0.5);
  }
  let rSky=rTree/(rToBank/rAcrossK+RIVER_TREE_SETBACK);
  let rOcc=(1.0-smoothstep(rSky-RIVER_TREE_SOFT,rSky+RIVER_TREE_SOFT,rRay.y/rH))*step(0.0,rRay.y)*select(RIVER_TREE_ESTUARY_SHARE,1.0,input.vRG.z>0.5);
  rSkyCol=mix(environmentRadiance,material.riverShade,rOcc*material.riverShadeOn);
}
// What the blend needs: the reflection by its Fresnel, the body by what the water takes of the light, the sun's glint, over the ground that shows through the rest.
rSkyCol*=mix(RIVER_SEA_SKY,1.0,rRiverShare);
var rCol=(rF*rSkyCol+(1.0-rF)*(1.0-rTrans)*(finalIrradiance+directDiffuse)+finalSpecularScaled)/rAlphaBase;
let rFoamCol=vec3<f32>(RIVER_FOAM_LIGHT)*(0.55*dot(environmentRadiance,vec3<f32>(0.3333))+0.10)*vec3<f32>(1.0,0.99,0.96);
rCol=mix(rCol,rFoamCol,rFoam);
rCol=mix(rCol,vec3<f32>(0.012,0.014,0.011)+rSkyCol*0.06,rWet*0.8);
rCol=mix(rCol,rFoamCol,rFleck*rAlphaCut);
color=rCol;
