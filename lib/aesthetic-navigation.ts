/** Missing parentId is a root folder, keeping existing projects compatible. */
export type AestheticNavigationFolder = {
  id: string;
  name: string;
  parentId?: string | null;
};

export function aestheticFolderTrail<T extends AestheticNavigationFolder>(folders: T[], folderId: string): T[] {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const trail: T[] = [];
  const visited = new Set<string>();
  let current = byId.get(folderId);
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    trail.unshift(current);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return trail;
}

export function aestheticFolderPath(folders: AestheticNavigationFolder[], folderId: string): string {
  return aestheticFolderTrail(folders, folderId).map((folder) => folder.name).join(" / ");
}

export function aestheticChildFolders<T extends AestheticNavigationFolder>(folders: T[], parentId: string | null): T[] {
  return folders.filter((folder) => (folder.parentId || null) === parentId);
}

export function applyAestheticFolderOrder<T extends AestheticNavigationFolder>(folders: T[], orders: Record<string, unknown>) {
  const groups = new Map<string, T[]>();
  for (const folder of folders) {
    const parent = folder.parentId || "root";
    const group = groups.get(parent) ?? [];
    group.push(folder);
    groups.set(parent, group);
  }
  for (const [parent, group] of groups) {
    const order = orders[parent];
    if (!Array.isArray(order)) continue;
    const positions = new Map(order.map((id, index) => [id, index]));
    group.sort((a, b) => (positions.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (positions.get(b.id) ?? Number.MAX_SAFE_INTEGER));
  }
  const offsets = new Map<string, number>();
  return folders.map((folder) => {
    const parent = folder.parentId || "root";
    const index = offsets.get(parent) ?? 0;
    offsets.set(parent, index + 1);
    return groups.get(parent)![index];
  });
}

export function moveAestheticFolder<T extends AestheticNavigationFolder>(folders: T[], id: string, offset: -1 | 1) {
  const folder = folders.find((item) => item.id === id);
  if (!folder) return null;
  const parentId = folder.parentId || null;
  const order = aestheticChildFolders(folders, parentId).map((item) => item.id);
  const index = order.indexOf(id);
  const destination = index + offset;
  if (destination < 0 || destination >= order.length) return null;
  [order[index], order[destination]] = [order[destination], order[index]];
  return { [parentId || "root"]: order };
}

/** Resolve by project-wide ID, not the folder currently being browsed. */
export function aestheticCarouselItems<T extends { id: string; mediaType: "image" | "pdf" }>(
  images: T[], imageIds: string[], kind: "images" | "plans",
): T[] {
  const mediaType = kind === "plans" ? "pdf" : "image";
  const byId = new Map(images.filter((image) => image.mediaType === mediaType).map((image) => [image.id, image]));
  return [...new Set(imageIds)].flatMap((id) => {
    const image = byId.get(id);
    return image ? [image] : [];
  });
}
