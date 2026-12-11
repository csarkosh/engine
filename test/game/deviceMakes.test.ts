import { describe, expect, it } from "vitest";
import { COMPILE_LABEL_MAX, compileLabel, createDeviceMakes, type MakesDevice } from "../../src/game/deviceMakes.js";

/** A device as the count meets one: its calls on a prototype, as a browser's are, each saying it ran. */
function fakeDevice(): { device: MakesDevice; ran: string[]; settle: (() => void)[] } {
  const ran: string[] = [];
  const settle: (() => void)[] = [];
  const later = (name: string) => (): Promise<unknown> => {
    ran.push(name);
    return new Promise((resolve) => settle.push(() => resolve(name)));
  };
  const proto = {
    createShaderModule(this: unknown, d: { code: string }) {
      ran.push(`module ${d.code}`);
      return { module: d.code, self: this };
    },
    createRenderPipeline: () => (ran.push("render"), { pipeline: "render" }),
    createRenderPipelineAsync: later("render async"),
    createComputePipeline: () => (ran.push("compute"), { pipeline: "compute" }),
    createComputePipelineAsync: later("compute async"),
  };
  return { device: Object.create(proto) as MakesDevice, ran, settle };
}
const turn = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("what a device is asked to make", () => {
  it("counts each kind as it is asked, and hands the device's own answer back", () => {
    const { device, ran } = fakeDevice();
    const makes = createDeviceMakes();
    makes.count(device);
    const made = device.createShaderModule({ code: "a" } as never) as { module: string; self: unknown };
    device.createShaderModule({ code: "b" } as never);
    device.createRenderPipeline({} as never);
    device.createComputePipeline({} as never);
    expect(made.module).toBe("a");
    // The device's own call ran on the device.
    expect(made.self).toBe(device);
    expect(ran).toEqual(["module a", "module b", "render", "compute"]);
    expect(makes.total).toEqual({ modules: 2, pipelines: 2, pipelinesAsync: 0 });
  });

  it("tells its listeners at the end of a frame that asked for something, and of no other", () => {
    const { device } = fakeDevice();
    const makes = createDeviceMakes();
    makes.count(device);
    let told = 0;
    const off = makes.onMade(() => told++);
    expect(makes.frameEnd()).toBe(false);
    device.createShaderModule({ code: "a" } as never);
    device.createRenderPipeline({} as never);
    expect(told).toBe(0);
    expect(makes.frameEnd()).toBe(true);
    expect(told).toBe(1);
    expect(makes.frameEnd()).toBe(false);
    expect(told).toBe(1);
    off();
    device.createRenderPipeline({} as never);
    makes.frameEnd();
    expect(told).toBe(1);
  });

  it("keeps a pipeline asked for off the page's thread pending until it lands, and tells of the frame it landed before", async () => {
    const { device, settle } = fakeDevice();
    const makes = createDeviceMakes();
    makes.count(device);
    let told = 0;
    makes.onMade(() => told++);
    void device.createRenderPipelineAsync({} as never);
    void device.createComputePipelineAsync({} as never);
    expect(makes.pending).toBe(2);
    expect(makes.total.pipelinesAsync).toBe(2);
    makes.frameEnd();
    expect(told).toBe(1);
    makes.frameEnd();
    expect(told).toBe(1);
    for (const land of settle) land();
    await turn();
    expect(makes.pending).toBe(0);
    makes.frameEnd();
    expect(told).toBe(2);
  });

  it("tells its listeners how many pipelines are made, and keeps how long the device was making them", async () => {
    const { device, settle } = fakeDevice();
    let now = 100;
    // A pipeline made while the caller waits takes the time its call took.
    const proto = Object.getPrototypeOf(device) as Record<"createRenderPipeline", (d: never) => unknown>;
    const sync = proto.createRenderPipeline;
    proto.createRenderPipeline = (d: never) => {
      now += 30;
      return sync(d);
    };
    const makes = createDeviceMakes(() => now);
    makes.count(device);
    const told: number[] = [];
    makes.onMade((made) => told.push(made));
    device.createShaderModule({ code: "a" } as never);
    device.createRenderPipeline({} as never);
    expect(makes.made).toBe(1);
    expect(makes.makingMs).toBe(30);
    // Pipelines asked for off the page's thread are made once they land; the time is while any is out, counted once.
    now = 200;
    void device.createRenderPipelineAsync({} as never);
    now = 250;
    void device.createComputePipelineAsync({} as never);
    // A pipeline made while the caller waits, with others out: its time is already counted.
    device.createRenderPipeline({} as never);
    makes.frameEnd();
    expect(told).toEqual([2]);
    now = 500;
    expect(makes.makingMs).toBe(330);
    settle[0]?.();
    await turn();
    expect(makes.made).toBe(3);
    now = 800;
    settle[1]?.();
    await turn();
    makes.frameEnd();
    expect(told).toEqual([2, 4]);
    now = 2000;
    expect(makes.made).toBe(4);
    expect(makes.makingMs).toBe(30 + 600);
  });

  it("leaves nothing out when the device throws at an ask off the page's thread", () => {
    const { device } = fakeDevice();
    const proto = Object.getPrototypeOf(device) as Record<"createRenderPipelineAsync", (d: never) => unknown>;
    proto.createRenderPipelineAsync = () => {
      throw new Error("lost");
    };
    let now = 10;
    const makes = createDeviceMakes(() => now);
    makes.count(device);
    expect(() => device.createRenderPipelineAsync({} as never)).toThrow("lost");
    now = 500;
    expect(makes.pending).toBe(0);
    expect(makes.made).toBe(0);
    expect(makes.makingMs).toBe(0);
  });

  it("takes its functions off the device when it stops, and off one device when it counts another", () => {
    const a = fakeDevice();
    const b = fakeDevice();
    const makes = createDeviceMakes();
    makes.count(a.device);
    expect(Object.keys(a.device).sort()).toEqual(["createComputePipeline", "createComputePipelineAsync", "createRenderPipeline", "createRenderPipelineAsync", "createShaderModule"]);
    makes.count(b.device);
    expect(Object.keys(a.device)).toEqual([]);
    a.device.createShaderModule({ code: "x" } as never);
    expect(makes.total.modules).toBe(0);
    let told = 0;
    makes.onMade(() => told++);
    makes.stop();
    expect(Object.keys(b.device)).toEqual([]);
    b.device.createShaderModule({ code: "y" } as never);
    expect(makes.frameEnd()).toBe(false);
    expect(told).toBe(0);
    // And the devices still answer by their own calls.
    expect(b.ran).toEqual(["module y"]);
  });

  it("never stands twice on one device: a count that begins on a device another wears removes that one first", () => {
    // A device kept from one session's renderer for the next (`keptDevice.ts`) is counted by the second's.
    const { device, ran } = fakeDevice();
    const first = createDeviceMakes();
    const second = createDeviceMakes();
    first.count(device);
    second.count(device);
    device.createShaderModule({ code: "x" } as never);
    expect(first.total.modules).toBe(0);
    expect(second.total.modules).toBe(1);
    expect(ran).toEqual(["module x"]);
    // The first's stop is its own: it removes nothing of the second's.
    first.stop();
    device.createShaderModule({ code: "y" } as never);
    expect(second.total.modules).toBe(2);
    second.stop();
    expect(Object.keys(device)).toEqual([]);
    device.createShaderModule({ code: "z" } as never);
    expect(second.total.modules).toBe(2);
    expect(ran).toEqual(["module x", "module y", "module z"]);
  });

  it("times each pipeline from its ask to its answer, and names the last to come back", async () => {
    const { device, settle } = fakeDevice();
    let now = 100;
    const makes = createDeviceMakes(() => now);
    makes.count(device);
    expect(makes.compile).toEqual({ sumMs: 0, maxMs: 0, last: null, lastAt: null });
    void device.createRenderPipelineAsync({ label: "pbr opaque" } as never);
    now = 110;
    void device.createComputePipelineAsync({} as never);
    // A shader module is no pipeline.
    device.createShaderModule({ code: "x" } as never);
    now = 400;
    settle[1]?.();
    await turn();
    expect(makes.compile).toEqual({ sumMs: 290, maxMs: 290, last: "compute", lastAt: 400 });
    now = 600;
    settle[0]?.();
    await turn();
    expect(makes.compile).toEqual({ sumMs: 790, maxMs: 500, last: "pbr opaque", lastAt: 600 });
    // One made while the caller waits: from the call to its return, which this fake makes at once.
    device.createRenderPipeline({ label: "sky" } as never);
    expect(makes.compile).toEqual({ sumMs: 790, maxMs: 500, last: "sky", lastAt: 600 });
  });

  it("names a pipeline by its label, else its kind, at most 40 characters", () => {
    expect(compileLabel({ label: "rain splash" }, "render")).toBe("rain splash");
    expect(compileLabel({ label: "" }, "render")).toBe("render");
    expect(compileLabel({}, "compute")).toBe("compute");
    expect(compileLabel(undefined, "compute")).toBe("compute");
    expect(compileLabel({ label: "x".repeat(60) }, "render")).toBe("x".repeat(COMPILE_LABEL_MAX));
    expect(COMPILE_LABEL_MAX).toBe(40);
  });
});
