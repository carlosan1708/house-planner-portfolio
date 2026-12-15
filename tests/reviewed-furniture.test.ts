import { describe, expect, it } from "vitest";
import { createDemoDistributionRecord } from "@/lib/demo-distribution";
import { parseHouseModel, type Wall } from "@/lib/house-distribution";
import { createFurnitureLayout, type FurnitureItem } from "@/lib/furniture-layout";
import { interiorDimensions } from "@/lib/interior-dimensions";
import { buildDistributionMeasurements } from "@/lib/distribution-export-measurements";

function example() {
  const { model } = createDemoDistributionRecord();
  const source = model.rooms[0].source;
  const walls: Wall[] = [
    [[0,0],[5,0]], [[0,0],[0,3]], [[5,3],[0,3]], [[5,0],[5,2]], [[5,3],[5,2]],
  ].map(([[x,y],[u,v]],i) => ({ id: "side-"+i, start: [x,y], end: [u,v], thickness: i === 1 ? .24 : .16, height: 3, source }));
  const piece: FurnitureItem = { id:"seat", kind:"chair", roomId:"studio", width:.5, depth:.6, height:.9,
    position:[1,1], rotation:Math.PI/2, label:{ en:"Chair", es:"Silla" } };
  return parseHouseModel({ ...model, rooms:[{...model.rooms[0], id:"studio", polygon:[[0,0],[5,0],[5,3],[0,3]]}],
    areaSchedule:undefined, walls, openings:[], fixtures:[], furniture:[piece] });
}

describe("reviewed furniture and wall faces", () => {
  it("preserves a reviewed layout across import and export without automatic additions", () => {
    const model = example();
    expect(createFurnitureLayout(model).items).toEqual(model.furniture);
    expect(createFurnitureLayout({...model, furniture:[]}).items).toEqual([]);
    const rows = buildDistributionMeasurements(model);
    expect(rows.filter(row=>row.entityType==="furniture").map(row=>row.value)).toEqual([.5,.6,.9]);
    expect(rows.find(row=>row.measurement==="interiorWidth")?.value).toBeCloseTo(4.8);
  });

  it("uses opposite half thicknesses across split reversed walls and skips open zones", () => {
    const {rooms:[room],walls} = example();
    const dims = interiorDimensions(room, walls)!;
    expect(dims.width).toBeCloseTo(4.8);
    expect(dims.depth).toBeCloseTo(2.84);
    expect(interiorDimensions(room, walls.slice(0,-1))).toBeUndefined();
    expect(interiorDimensions({polygon:[[0,0],[5,0],[5,3],[1,3]]},walls)).toBeUndefined();
  });

  it("checks rotated edges against walls and rejects collisions and untrusted fields", () => {
    const model = example(), item = model.furniture![0];
    for (const change of [{position:[.40,1]}, {roomId:"missing"}, {kind:"other"}, {width:0}, {height:Infinity}, {rotation:NaN}])
      expect(()=>parseHouseModel({...model, furniture:[{...item,...change}]})).toThrow();
    expect(()=>parseHouseModel({...model, furniture:[item,item]})).toThrow(/Duplicate/);
    expect(()=>parseHouseModel({...model, furniture:[item,{...item,id:"second"}]})).toThrow(/Overlapping/);
  });
});

it("keeps the calibrated raster tied to a permitted source and limits its dimensions", () => {
  const model = example();
  const planOverlay = {
    source: model.rooms[0].source, origin:[0,1], pixelsPerMetre:25,
    png:"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lUwAAAAASUVORK5CYII=",
  };
  const parse = (change: object) => parseHouseModel({...model, planOverlay:{...planOverlay,...change}});
  expect(parse({}).planOverlay).toMatchObject({width:1,height:1,clearances:[]});
  expect(() => parse({source:{...planOverlay.source,documentId:"other"}})).toThrow(/source/);
  expect(() => parse({png:"https://example.com/file.png"})).toThrow(/PNG/);
  expect(() => parse({pixelsPerMetre:0})).toThrow();
  expect(() => parse({clearances:[{roomId:"missing",start:[0,0],end:[1,1]}]})).toThrow(/room/);
  const enlarged = Buffer.from(planOverlay.png, "base64");
  enlarged.writeUInt32BE(100000,16);
  expect(() => parse({png:enlarged.toString("base64")})).toThrow();
});
