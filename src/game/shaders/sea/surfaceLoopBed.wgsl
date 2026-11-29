const OCEAN_WIND_HS_SIGMAS:f32=4.0;
fn oceanWindBedKeep(room:f32,chop:f32)->f32{
  return min(1.0,room/max(OCEAN_WIND_HS_SIGMAS*material.oceanWindStats.x*chop,1.0e-6));
}
