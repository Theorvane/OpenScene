import { mkdtemp, mkdir, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { subtitleDirectory } from "../src/main/subtitlePathBoundary";

it("rejects native directory links and linked ancestors using metadata only", async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "openscene-subtitle-boundary-"));
  try {
    const physical = join(root, "physical"); const child = join(physical, "subtitles"); const link = join(root, "linked");
    await mkdir(child, { recursive: true });
    await symlink(physical, link, process.platform === "win32" ? "junction" : "dir");
    expect(await subtitleDirectory(physical)).toMatchObject({ path: physical });
    await expect(subtitleDirectory(link)).rejects.toThrow();
    await expect(subtitleDirectory(join(link, "subtitles"))).rejects.toThrow();
  } finally { await rm(root, { recursive: true, force: true }); }
});
