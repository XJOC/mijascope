// What the comparison scripts share: asking a product whether it answers, and
// reading from the registry how much it downloads.
import { execFileSync } from 'node:child_process';
import { get } from 'node:http';
import { availableParallelism, cpus, totalmem } from 'node:os';

export const MIB = 1024 * 1024;

export const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
export const seconds = since => Math.round((performance.now() - since) / 10) / 100;

export function healthy({ port, health }) {
  return new Promise(done => {
    const request = get({ host: '127.0.0.1', port, path: health, agent: false }, response => {
      response.resume();
      done(response.statusCode === 200);
    });
    request.setTimeout(1000, () => request.destroy());
    request.on('error', () => done(false));
  });
}

// An emulated image starts many times slower, which would decide the result.
export function nativeArchitecture(image) {
  const architecture = docker('image', 'inspect', '--format', '{{.Architecture}}', image);
  const native = process.arch === 'x64' ? 'amd64' : process.arch;
  if (architecture !== native) throw new Error(`${image} would run emulated: ${architecture} on ${native}`);
  return architecture;
}

// What a machine without any of the layers downloads: their compressed bytes in
// the registry, for its own architecture. Images that share a layer fetch it once.
export function downloadMB(images, architecture) {
  const inspect = reference => JSON.parse(docker('buildx', 'imagetools', 'inspect', '--raw', reference));
  const layersOf = image => {
    const manifest = inspect(image);
    // An image built for one architecture has no list to choose from.
    if (manifest.layers) return manifest.layers;
    const { digest } = manifest.manifests
      .find(({ platform }) => platform.os === 'linux' && platform.architecture === architecture);
    return inspect(`${image.split(':')[0]}@${digest}`).layers;
  };
  const sizes = new Map(images.flatMap(layersOf).map(({ digest, size }) => [digest, size]));
  return Math.round([...sizes.values()].reduce((total, size) => total + size, 0) / 1e4) / 100;
}

export const machine = () => ({
  processors: availableParallelism(),
  model: cpus()[0].model,
  memoryGiB: Math.round(totalmem() / MIB / 102.4) / 10,
});
