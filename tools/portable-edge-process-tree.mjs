function creationTicks(row) {
  const value = row?.CreationDate;
  if (typeof value !== "string" || !/^[1-9]\d{0,18}$/u.test(value))
    throw new Error("Profile process identity incomplete");
  return BigInt(value);
}

export function includeProcessDescendants(inventory, owned) {
  const childrenByParent = new Map();
  for (const row of inventory) {
    const children = childrenByParent.get(row.ParentProcessId);
    if (children) children.push(row);
    else childrenByParent.set(row.ParentProcessId, [row]);
  }

  const byPid = new Map(inventory.map((p) => [p.ProcessId, p]));
  // The Set iterator also visits descendants added during traversal.
  for (const pid of owned) {
    const parentTime = creationTicks(byPid.get(pid));
    for (const child of childrenByParent.get(pid) ?? []) {
      if (owned.has(child.ProcessId)) continue;
      // A row older than its claimed parent belongs to an earlier PID owner.
      if (creationTicks(child) < parentTime) continue;
      owned.add(child.ProcessId);
    }
  }
}
