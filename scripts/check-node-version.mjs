const requiredMajor = 24;
const actualMajor = Number.parseInt(process.versions.node, 10);

if (actualMajor !== requiredMajor) {
  console.error(
    `Humm packaging requires Node ${requiredMajor}.x; found ${process.versions.node}. Run your version manager for .nvmrc first.`,
  );
  process.exit(1);
}
