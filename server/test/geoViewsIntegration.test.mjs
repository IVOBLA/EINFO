// Sicht einfo.poi_src mit erfundenen Objekten: Punkt, Fläche, Gebäude und doppelte Einträge. Nur gegen die Wegwerf-Datenbank der CI.
import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

test("Einrichtungen in Gebäuden zählen, doppelte Einträge nur einmal",{skip:process.env.EINFO_DB_INTEGRATION!=="1"},async()=>{
  assert.equal(process.env.PGHOST,"127.0.0.1");
  assert.equal(process.env.PGUSER,"einfo_ci");
  const {default:pg}=await import("pg"),name="einfo_ci_geo_views";
  const options={host:"127.0.0.1",port:Number(process.env.PGPORT||5432),user:"einfo_ci",password:process.env.PGPASSWORD};
  const admin=new pg.Client({...options,database:"einfo_ci"});
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name} TEMPLATE template0`);
  const db=new pg.Client({...options,database:name});
  try{
    await db.connect();
    const columns="osm_id bigint, name text, amenity text, shop text, tourism text, leisure text, building text, tags hstore";
    await db.query(`CREATE EXTENSION postgis; CREATE EXTENSION hstore; CREATE SCHEMA einfo;
      CREATE TABLE planet_osm_point(${columns}, way geometry(Point,3857));
      CREATE TABLE planet_osm_polygon(${columns}, way geometry(Geometry,3857));
      CREATE TABLE einfo.municipalities(id int, name text, geom geometry(MultiPolygon,4326));`);
    const box=(x,y,size)=>`ST_MakeEnvelope(${x},${y},${x+size},${y+size},3857)`;
    const polygon=(id,label,amenity,building,tags,shape)=>db.query(`INSERT INTO planet_osm_polygon(osm_id,name,amenity,building,tags,way) VALUES($1,$2,$3,$4,$5::hstore,${shape})`,[id,label,amenity,building,tags]);
    const node=(id,label,amenity,tags,x,y)=>db.query(`INSERT INTO planet_osm_point(osm_id,name,amenity,tags,way) VALUES($1,$2,$3,$4::hstore,ST_SetSRID(ST_MakePoint(${x},${y}),3857))`,[id,label,amenity,tags]);
    await polygon(1,"Feuerwehrhaus Musterdorf","fire_station","yes","",box(0,0,20));           // nur als Gebäude eingetragen
    await polygon(2,"Volksschule Testkirchen","school","school","",box(1000,0,20));            // Punkt gleicher Art im Gebäude
    await node(3,"Volksschule Testkirchen","school","",1010,10);
    await polygon(4,"Schulgelände","school",null,"",box(2000,0,200));                          // Fläche, darin ein Schulgebäude
    await polygon(5,"Schulgebäude","school","yes","",box(2050,50,20));
    await polygon(6,"Haus mit Apotheke","social_facility","yes","",box(3000,0,20));             // Punkt anderer Art im Gebäude
    await node(7,"Apotheke","pharmacy","",3010,10);
    await polygon(8,"Pumpwerk",null,"yes","man_made=>pumping_station",box(4000,0,20));
    await polygon(9,"Wohnhaus",null,"house","",box(5000,0,20));                                 // keine Einrichtung
    await node(10,"","",`emergency=>fire_hydrant`,6000,0);
    await db.query("UPDATE planet_osm_point SET amenity=NULL WHERE osm_id=10");
    const sql=(await readFile(new URL("../../feldkirchen-adressen/postgis_pipeline/06_create_views.sql",import.meta.url),"utf8")).replace("\\ir geo_target.sql","");
    assert.doesNotMatch(sql,/^\\/m);
    const read=async()=>(await db.query("SELECT osm_id::int AS id,category_norm FROM einfo.poi_src ORDER BY osm_id")).rows.map(r=>[r.id,r.category_norm]);
    const expected=[[1,"amenity:fire_station"],[3,"amenity:school"],[4,"amenity:school"],[6,"amenity:social_facility"],[7,"amenity:pharmacy"],[8,"man_made:pumping_station"],[10,"emergency:fire_hydrant"]];
    await db.query(sql);
    assert.deepEqual(await read(),expected);
    // Zweiter Lauf ergibt dasselbe, ein Fehler in derselben Transaktion lässt die bisherigen Sichten stehen.
    await db.query(sql);
    await assert.rejects(db.query(`BEGIN; ${sql} SELECT 1/0; COMMIT;`));
    await db.query("ROLLBACK");
    assert.deepEqual(await read(),expected);
  }finally{
    await db.end().catch(()=>{});
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.end();
  }
});
