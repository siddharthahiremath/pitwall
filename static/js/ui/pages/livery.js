// /livery inside the site's router (an old server without the /livery route): the designer is a full-screen page of its own.
export function mount() { location.replace("/customizer.html"); return () => {}; }
