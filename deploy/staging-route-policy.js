function getDefaultRouteInterfaces(routePath, routeTable) {
  const ipv4 = routePath.endsWith("/route");
  const lines = routeTable.split(/\r?\n/);
  const routeLines = ipv4 ? lines.slice(1) : lines;
  const interfaces = [];

  for (const line of routeLines) {
    const fields = line.trim().split(/\s+/);
    if (ipv4) {
      if (fields.length >= 8 && fields[1] === "00000000") interfaces.push(fields[0]);
    } else if (
      fields.length >= 10 &&
      fields[0] === "00000000000000000000000000000000" &&
      fields[1] === "00"
    ) {
      interfaces.push(fields[9]);
    }
  }
  return interfaces;
}

module.exports = { getDefaultRouteInterfaces };
