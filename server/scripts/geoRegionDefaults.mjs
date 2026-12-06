// Regional installation defaults. Region, name and bounding rectangle come
// from the installer's single region selection; no second regional lookup.
export async function configureRegion({region,name,bbox,regionStore,weatherStore,pegelStore}) {
  if (!/^AT-[1-9]$/.test(region) || typeof name !== "string" || !name.trim() ||
      !Array.isArray(bbox) || bbox.length !== 4 || !bbox.every(Number.isFinite) ||
      bbox[0] >= bbox[2] || bbox[1] >= bbox[3] || bbox[0] < -180 || bbox[2] > 180 ||
      bbox[1] < -90 || bbox[3] > 90) throw Error("Ungültige Geo-Region");
  const current = await regionStore.get();
  // Only seed a fresh installation. Admin settings take precedence thereafter.
  if (!current.region && region !== "AT-2") {
    await weatherStore.update(custom=>({
      ...custom,
      area:{name,bbox,gridSpacingKm:10,...custom.area},
      providers:{stations:["geosphere"],...custom.providers},
    }),"installer");
    await pegelStore.update(settings=>{
      const source=settings.source;
      return Array.isArray(source) && source.length===2 && source.includes("ktn-abfluss") && source.includes("ktn-see")
        ? {...settings,source:["ehyd-wfs"]} : settings;
    },"installer");
  }
  await regionStore.update(settings=>({...settings,region}),"installer");
}
