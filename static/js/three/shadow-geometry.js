// Three r160 builds the colour list before it traverses the scene again for
// shadows. Restrict depth-only substitutions to that second traversal. This
// avoids submitting a hidden duplicate of each car to every colour camera.
// Do not change visibility during a material draw or from a mirror camera.
export function shadowGeometry(renderer,scene,camera,world,kit) {
  const map=renderer.shadowMap, draw=map.render;
  const swapped=[], inner=[], outer=[];
  function silhouettes(wide) {
    for(const car of world.cars.values()) {
      if(!car.caster || !car.hi.visible || !(wide || car.smallShadow)) continue;
      car.caster.visible=true;
      car.hi.visible=false;
      swapped.push(car);
    }
  }
  map.render=function(lights,root,lens) {
    if(root!==scene || lens!==camera || !lights.length || !map.enabled ||
        !map.autoUpdate) return draw.call(this,lights,root,lens);
    inner.length=outer.length=0;
    for(const light of lights) (light===world.shadows.far ? outer : inner).push(light);
    const wide=outer.length>0 && (outer[0].shadow.autoUpdate || outer[0].shadow.needsUpdate);
    try {
      // Keep the exact articulated silhouette in the contact region. The
      // 316 m outer map can't resolve the arms, spokes or separate branches.
      kit(true);
      silhouettes(false);
      if(inner.length) draw.call(this,inner,root,lens);
      if(wide) {
        silhouettes(true);
        world.trees?.secondary(true);
        draw.call(this,outer,root,lens);
      }
    } finally {
      for(const car of swapped) {
        car.caster.visible=false;
        car.hi.visible=true;
      }
      swapped.length=0;
      if(wide) world.trees?.secondary(false);
      kit(false);
    }
  };
}
