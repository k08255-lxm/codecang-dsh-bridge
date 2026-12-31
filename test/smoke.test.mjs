import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import runtimeVersions from '../src/runtime-versions.cjs';
import { runtimeConfig } from '../src/config.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

test('supported DSH versions cover 0.2.2 through 0.4.0-rc.2 and 0.4.1-alpha.1 with strict Node floors', () => {
  const v04 = ['0.4.0-alpha.1', '0.4.0-alpha.2', '0.4.0-alpha.3', '0.4.0-rc.1', '0.4.0-rc.2', '0.4.1-alpha.1'];
  for (const v of ['0.3.0-rc.1', '0.3.0-rc.2', '0.3.0-rc.3', '0.3.0-rc.4', '0.3.0-rc.5', ...v04]) {
    assert.equal(runtimeVersions.supportsNode(v, '24.22.3'), true, v);
    assert.equal(runtimeVersions.supportsNode(v, '26.13.1'), true, v);
    assert.equal(runtimeVersions.supportsNode(v, '24.22.2'), false, v);
    assert.equal(runtimeVersions.hasCordisInSdk(v), true, v);
  }
  assert.equal(runtimeVersions.hasProgressUpdatesInSdk('0.3.0-rc.5'), false);
  assert.equal(runtimeVersions.hasWorkflowInBase('0.3.0-rc.5'), true);
  for (const v of v04) {
    assert.equal(runtimeVersions.hasProgressUpdatesInSdk(v), true, v);
    assert.equal(runtimeVersions.hasWorkflowInBase(v), false, v);
    assert.equal(runtimeVersions.approvalRequiresSystemPromptInject(v), v === '0.4.1-alpha.1', v);
  }
  assert.equal(runtimeVersions.supportsNode('0.2.2-rc.5', '22.15.0'), true);
});

test('standalone CLI runs --version and --help without CodeCang', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const ver = execFileSync(process.execPath, [path.join(root, 'src/cli.mjs'), '--version'], { encoding: 'utf8' }).trim();
  assert.equal(ver, pkg.version);
  const help = execFileSync(process.execPath, [path.join(root, 'src/cli.mjs'), '--help'], { encoding: 'utf8' });
  assert.match(help, /DSH Subagent MCP/);
  assert.match(help, /mcp [--desktop]/);
});

test('runtimeConfig composes 0.3.0-rc.5, 0.4.0-rc.2, and 0.4.1-alpha.1 presets without legacy host rows', t => {
  for (const version of ['0.3.0-rc.5', '0.4.0-alpha.1', '0.4.0-rc.2', '0.4.1-alpha.1']) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-bridge-standalone-'));
    t.after(() => fs.rmSync(home, { recursive: true, force: true }));
    const pkgRoot = path.join(home, 'node_modules', '@deepseek-ai', 'dsh');
    const cli = path.join(pkgRoot, 'bin', 'dsh.mjs');
    fs.mkdirSync(path.dirname(cli), { recursive: true });
    fs.writeFileSync(cli, '');
    fs.writeFileSync(path.join(pkgRoot, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', version }));
    for (const mod of ['dsh-agent-preset', 'dsh-agent-preset-registry']) {
      const dir = path.join(home, 'node_modules', '@deepseek-ai', mod);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'index.js'), '');
    }
    const presets = path.join(home, 'node_modules', '@deepseek-ai', 'dsh-web-app', 'presets');
    fs.mkdirSync(presets, { recursive: true });
    fs.writeFileSync(path.join(presets, 'standard.patch.yml'), '[]\n');
    fs.writeFileSync(path.join(presets, 'minimal.patch.yml'), '[]\n');
    const cfg = runtimeConfig(path.join(home, 'state'), cli);
    const patch = fs.readFileSync(cfg.patch, 'utf8');
    assert.match(patch, /id: tool-cordis\n  disabled: true/);
    assert.doesNotMatch(patch, /dsh-tool-cordis\/host/);
    assert.doesNotMatch(patch, /id: workspace\n|id: preset-standard/);
    if (version.startsWith('0.4.')) {
      assert.match(patch, /id: progress-updates\n  disabled: true/);
      assert.doesNotMatch(patch, /id: workflow-ptc|id: tool-workflow/);
    } else {
      assert.doesNotMatch(patch, /id: progress-updates/);
    }
    if (version === '0.4.1-alpha.1') {
      assert.match(patch, /id: approval\n  inject: \[systemPrompt\]/);
    } else {
      assert.doesNotMatch(patch, /id: approval\n  inject: \[systemPrompt\]/);
    }
  }
});
