'use strict';

/**
 * Tests für src/lib/nodes.ts (createNodes + setNodes)
 *
 * Ausführen:  node --test test/nodes.test.js
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createNodes, setNodes } = require('../build/lib/nodes');
const { bytetoMb, used_level, prepareNameForId, removeNamespace } = require('../build/lib/methods');

// ─── Adapter-Mock ─────────────────────────────────────────────────────────────

function makeAdapter(overrides = {}) {
    const states  = {};
    const objects = {};
    const logs    = { debug: [], info: [], warn: [], error: [] };

    const proxmox = {
        getNodeStatus: async () => ({
            uptime: 86400,
            wait: 0.01,
            memory: { used: 4 * 1024 * 1024 * 1024, total: 16 * 1024 * 1024 * 1024, free: 12 * 1024 * 1024 * 1024 },
            swap:   { used: 0, free: 2 * 1024 * 1024 * 1024, total: 2 * 1024 * 1024 * 1024 },
            loadavg: ['0.5', '0.4', '0.3'],
        }),
        getNodeDisks: async () => [],
        getNodeDisksSmart: async () => null,
    };

    const adapter = {
        namespace: 'proxmox.0',
        config: {
            requestCephInformation: false,
            requestHAInformation:   false,
            requestDiskInformation: false,
            ...overrides.config,
        },
        objects,
        instanceIds: new Map(),
        // Die lib-Module nutzen die Adapter-Timer, im Mock laufen sie als echte Timer
        setTimeout:   (fn, ms) => setTimeout(fn, ms),
        clearTimeout: (t) => clearTimeout(t),
        log: {
            debug: (m) => logs.debug.push(m),
            info:  (m) => logs.info.push(m),
            warn:  (m) => logs.warn.push(m),
            error: (m) => logs.error.push(m),
        },
        proxmox,
        _states: states,
        _logs:   logs,

        setObjectNotExistsAsync: async (id, obj) => { if (!objects[id]) objects[id] = obj; },
        extendObjectAsync:       async (id, obj)  => { objects[id] = { ...(objects[id] || {}), ...obj }; },
        setStateChangedAsync:    async (id, val)  => { states[id] = typeof val === 'object' && val !== null && 'val' in val ? val.val : val; },
        setStateAsync:           async (id, val)  => { states[id] = typeof val === 'object' && val !== null && 'val' in val ? val.val : val; },
        getForeignObjectAsync:   async (id)       => objects[id] ?? null,
        getForeignObjectsAsync:  async (pattern, type) => Object.fromEntries(
            Object.entries(objects).filter(([id, obj]) => id.startsWith(pattern.replace(/\*$/, '')) && obj.type === type),
        ),
        delForeignObjectAsync:   async (id)       => {
            for (const key of Object.keys(objects)) {
                if (key === id || key.startsWith(`${id}.`)) delete objects[key];
            }
        },
        delForeignStateAsync:    async (id)       => { delete states[id]; },
        subscribeForeignStates:  () => {},
        restart:                 () => { adapter._restarted = true; },
        _restarted: false,

        bytetoMb,
        used_level,
        prepareNameForId,
        removeNamespace: removeNamespace.bind({ namespace: 'proxmox.0' }),

        createCustomState: async function(sid, name, type, val) {
            const key = `${sid}.${name}`;
            await this.setObjectNotExistsAsync(key, { type: 'state', common: { name }, native: {} });
            await this.setStateChangedAsync(key, { val, ack: true });
        },

        createCeph: async () => {},
        createHA:   async () => {},
        createVM:   async () => [],

        ...overrides,
    };

    adapter.createNodes = createNodes.bind(adapter);
    adapter.setNodes    = setNodes.bind(adapter);

    return adapter;
}

function makeNode(overrides = {}) {
    return {
        node: 'pve',
        type: 'node',
        status: 'online',
        cpu: 0.05,
        maxcpu: 8,
        ...overrides,
    };
}

// ─── Tests createNodes ────────────────────────────────────────────────────────

describe('createNodes', () => {

    it('legt Node-Channel-Objekt an', async () => {
        const adapter = makeAdapter();
        await adapter.createNodes([makeNode()]);

        assert.ok(adapter.objects['proxmox.0.node_pve'], 'Channel soll existieren');
    });

    it('legt Shutdown- und Reboot-Button-States an', async () => {
        const adapter = makeAdapter();
        await adapter.createNodes([makeNode()]);

        assert.ok(adapter.objects['proxmox.0.node_pve.shutdown']);
        assert.ok(adapter.objects['proxmox.0.node_pve.reboot']);
    });

    it('setzt Status-State', async () => {
        const adapter = makeAdapter();
        await adapter.createNodes([makeNode()]);

        assert.equal(adapter._states['proxmox.0.node_pve.status'], 'online');
    });

    it('erstellt CPU-State für Online-Node', async () => {
        const adapter = makeAdapter();
        await adapter.createNodes([makeNode({ cpu: 0.1 })]);

        assert.ok(adapter._states['proxmox.0.node_pve.cpu'] !== undefined, 'CPU-State soll existieren');
        assert.equal(adapter._states['proxmox.0.node_pve.cpu'], 10.0); // 0.1 * 10000 / 100
    });

    it('erstellt Memory-States aus nodeStatus', async () => {
        const adapter = makeAdapter();
        await adapter.createNodes([makeNode()]);

        assert.ok(adapter._states['proxmox.0.node_pve.memory.used'] !== undefined);
        assert.ok(adapter._states['proxmox.0.node_pve.memory.total'] !== undefined);
        assert.ok(adapter._states['proxmox.0.node_pve.memory.used_lev'] !== undefined);
    });

    it('überspringt Memory-States für Offline-Node', async () => {
        const adapter = makeAdapter();
        await adapter.createNodes([makeNode({ status: 'offline' })]);

        assert.equal(adapter._states['proxmox.0.node_pve.memory.used'], undefined);
    });

    it('gibt nur vorhandene Nodes und VMs zurück und löscht selbst nichts', async () => {
        const adapter = makeAdapter({ createVM: async () => ['qemu_vm'] });
        adapter.objects['proxmox.0.node_oldpve'] = { type: 'channel', native: { type: 'node' } };

        const keep = await adapter.createNodes([makeNode()]);

        assert.deepEqual(keep, ['node_pve', 'qemu_vm']);
        assert.ok(adapter.objects['proxmox.0.node_oldpve'], 'Gelöscht wird erst in getNodes()');
    });

    it('gibt null zurück wenn createVM nicht vollständig war', async () => {
        const adapter = makeAdapter({ createVM: async () => null });

        assert.equal(await adapter.createNodes([makeNode()]), null);
    });

    it('verarbeitet mehrere Nodes', async () => {
        const adapter = makeAdapter();
        await adapter.createNodes([makeNode({ node: 'pve1' }), makeNode({ node: 'pve2' })]);

        assert.ok(adapter.objects['proxmox.0.node_pve1']);
        assert.ok(adapter.objects['proxmox.0.node_pve2']);
    });

    it('fängt getNodeStatus-Fehler ab ohne Crash', async () => {
        const adapter = makeAdapter();
        adapter.proxmox.getNodeStatus = async () => { throw new Error('Connection refused'); };

        await assert.doesNotReject(() => adapter.createNodes([makeNode()]));
        assert.ok(adapter._logs.error.some(m => m.includes('Fehler beim Abrufen des Node-Status')));
    });
});

// ─── Disk-Abfrage abgeschaltet (#774) ─────────────────────────────────────────

describe('createNodes – Objekte der Disks (#774)', () => {
    const SID = 'proxmox.0.node_pve';

    /** Ein Node, dessen Disk sda bei einem früheren Start angelegt wurde */
    async function createdWithDisk() {
        const adapter = makeAdapter({ config: { requestDiskInformation: true } });
        adapter.proxmox.getNodeDisks = async () => [{ devpath: '/dev/sda', type: 'ssd', health: 'PASSED', model: 'WDC' }];
        await adapter.createNodes([makeNode()]);
        assert.ok(adapter.objects[`${SID}.disk_sda.health`]);
        assert.equal(adapter._states[`${SID}.disk_sda.health`], 'PASSED');
        return adapter;
    }

    const diskIds = map => Object.keys(map).filter(id => id.startsWith(`${SID}.disk_`));
    const removedLogs = adapter => adapter._logs.info.filter(m => m.includes('Removed the disk information'));

    for (const status of ['online', 'offline']) {
        it(`Abfrage aus: entfernt disk_sda samt States, Node ${status}`, async () => {
            const adapter = await createdWithDisk();
            adapter.config.requestDiskInformation = false;

            await adapter.createNodes([makeNode({ status })]);

            assert.deepEqual(diskIds(adapter.objects), []);
            assert.deepEqual(diskIds(adapter._states), []);
            assert.ok(adapter.objects[`${SID}.memory.used`], 'die anderen Objekte des Nodes bleiben');
            assert.ok(adapter._states[`${SID}.memory.used`] !== undefined, 'die anderen States des Nodes bleiben');
            assert.equal(removedLogs(adapter).length, 1);
        });
    }

    it('Abfrage an: löscht nichts, auch wenn Proxmox die Disk nicht mehr meldet', async () => {
        const adapter = await createdWithDisk();
        const objectIds = diskIds(adapter.objects);
        const stateIds = diskIds(adapter._states);
        adapter.proxmox.getNodeDisks = async () => [];

        await adapter.createNodes([makeNode()]);

        assert.deepEqual(diskIds(adapter.objects), objectIds);
        assert.deepEqual(diskIds(adapter._states), stateIds);
    });

    it('loggt nichts, wenn es keine Disk-Objekte gibt', async () => {
        const adapter = makeAdapter();
        await adapter.createNodes([makeNode()]);

        assert.equal(removedLogs(adapter).length, 0);
    });
});

// ─── Tests setNodes ───────────────────────────────────────────────────────────

describe('setNodes', () => {

    it('aktualisiert Status-State für bekannten Node', async () => {
        const adapter = makeAdapter();
        adapter.objects['proxmox.0.node_pve'] = { type: 'channel', native: { type: 'node' } };

        await adapter.setNodes([makeNode()]);

        assert.equal(adapter._states['proxmox.0.node_pve.status'], 'online');
    });

    it('ruft restart() auf bei unbekanntem Online-Node', async () => {
        const adapter = makeAdapter();
        // Kein Objekt für pve registriert

        await adapter.setNodes([makeNode({ status: 'online' })]);

        assert.equal(adapter._restarted, true);
    });

    it('BUG FIX: setzt offline-Status NUR einmal', async () => {
        const adapter = makeAdapter();
        adapter.objects['proxmox.0.node_pve'] = { type: 'channel', native: { type: 'node' } };

        const statusCallIds = [];
        const origFn = adapter.setStateChangedAsync.bind(adapter);
        adapter.setStateChangedAsync = async (id, val) => {
            if (id.includes('.status')) statusCallIds.push(id);
            return origFn(id, val);
        };

        await adapter.setNodes([makeNode({ status: 'offline' })]);

        const offlineStatusCalls = statusCallIds.filter(id => id === 'proxmox.0.node_pve.status');
        assert.equal(offlineStatusCalls.length, 1, 'Status soll genau 1× gesetzt werden (kein Doppel-Set)');
    });

    it('leert die Laufzeit als Text, wenn der Node offline geht', async () => {
        const adapter = makeAdapter();
        adapter.objects['proxmox.0.node_pve'] = { type: 'channel', native: { type: 'node' } };

        const calls = [];
        const origFn = adapter.setStateChangedAsync.bind(adapter);
        adapter.setStateChangedAsync = async (id, val) => {
            calls.push([id, val]);
            return origFn(id, val);
        };

        await adapter.setNodes([makeNode({ status: 'offline' })]);

        assert.deepEqual(
            calls.find(([id]) => id === 'proxmox.0.node_pve.uptime_text'),
            ['proxmox.0.node_pve.uptime_text', { val: '', ack: true }],
        );
    });

    it('aktualisiert CPU-State für Online-Node', async () => {
        const adapter = makeAdapter();
        adapter.objects['proxmox.0.node_pve'] = { type: 'channel', native: { type: 'node' } };

        await adapter.setNodes([makeNode({ cpu: 0.25 })]);

        assert.equal(adapter._states['proxmox.0.node_pve.cpu'], 25.0); // 0.25 * 10000 / 100
    });

    it('aktualisiert Uptime aus NodeStatus', async () => {
        const adapter = makeAdapter();
        adapter.objects['proxmox.0.node_pve'] = { type: 'channel', native: { type: 'node' } };

        await adapter.setNodes([makeNode()]);

        assert.equal(adapter._states['proxmox.0.node_pve.uptime'], 86400);
    });

    it('aktualisiert Memory aus NodeStatus', async () => {
        const adapter = makeAdapter();
        adapter.objects['proxmox.0.node_pve'] = { type: 'channel', native: { type: 'node' } };

        await adapter.setNodes([makeNode()]);

        assert.ok(adapter._states['proxmox.0.node_pve.memory.used'] !== undefined);
    });

    it('fängt getNodeStatus-Fehler ab ohne Crash', async () => {
        const adapter = makeAdapter();
        adapter.objects['proxmox.0.node_pve'] = { type: 'channel', native: { type: 'node' } };
        adapter.proxmox.getNodeStatus = async () => { throw new Error('timeout'); };

        await assert.doesNotReject(() => adapter.setNodes([makeNode()]));
        assert.ok(adapter._logs.error.some(m => m.includes('Fehler beim Abrufen des Node-Status')));
    });
});

// ─── Abos (#703) ──────────────────────────────────────────────────────────────

describe('Button-Abos (#703)', () => {
    it('createNodes abonniert keine einzelnen Buttons, subscribeStates("*") deckt sie ab', async () => {
        const subscribed = [];
        const adapter = makeAdapter({ subscribeForeignStates: id => subscribed.push(id) });

        await adapter.createNodes([makeNode()]);

        assert.deepEqual(subscribed, []);
    });
});

// ─── SMART-Text ───────────────────────────────────────────────────────────────

describe('SMART-Text', () => {
    const disk = { devpath: '/dev/sda', type: 'ssd', health: 'PASSED', wearout: 91, model: 'WDC WDS500G1R0A' };
    const sid  = 'proxmox.0.node_pve.disk_sda.smart';

    // Aufbau wie von PVE::Diskmanage::get_smart_data für ATA: id rechtsbündig, raw als Text
    const ataSmart = {
        data: {
            type: 'ata',
            health: 'PASSED',
            attributes: [
                { id: '  5', name: 'Reallocated_Sector_Ct',   flags: '-O--CK', value: 100, normalized: 100, worst: 100, threshold: 0, fail: '-', raw: '0' },
                { id: '173', name: 'Average_PE_Cycles_TLC',   flags: '-O--CK', value: 100, normalized: 100, worst: 100, threshold: 0, fail: '-', raw: '91' },
                { id: '194', name: 'Temperature_Celsius',     flags: '-O---K', value: 67,  normalized: 67,  worst: 47,  threshold: 0, fail: '-', raw: '33 (Min/Max 20/53)' },
                { id: '230', name: 'Media_Wearout_Indicator', flags: '-O--CK', value: 9,   normalized: 9,   worst: 9,   threshold: 0, fail: '-', raw: '0x00b2014a0002' },
                { id: '241', name: 'Host_Writes_GiB',         flags: '-O--CK', value: 253, normalized: 253, worst: 253, threshold: 0, fail: '-', raw: '23456' },
            ],
        },
    };
    const ataText = [
        'ID\tNAME\tVALUE\tWORST\tTHRESH\tFAIL\tRAW',
        '5\tReallocated_Sector_Ct\t100\t100\t0\t-\t0',
        '173\tAverage_PE_Cycles_TLC\t100\t100\t0\t-\t91',
        '194\tTemperature_Celsius\t67\t47\t0\t-\t33 (Min/Max 20/53)',
        '230\tMedia_Wearout_Indicator\t9\t9\t0\t-\t0x00b2014a0002',
        '241\tHost_Writes_GiB\t253\t253\t0\t-\t23456',
    ].join('\n');

    function makeDiskAdapter(smart, diskOverrides = {}) {
        const adapter = makeAdapter({ config: { requestDiskInformation: true } });
        adapter.proxmox.getNodeDisks      = async () => [{ ...disk, ...diskOverrides }];
        adapter.proxmox.getNodeDisksSmart = async () => smart;
        return adapter;
    }

    it('createNodes legt smart für eine SATA-SSD als Tabelle an', async () => {
        const adapter = makeDiskAdapter(ataSmart);
        await adapter.createNodes([makeNode()]);

        assert.ok(adapter.objects[sid], 'smart soll angelegt werden');
        assert.equal(adapter._states[sid], ataText);
    });

    it('die Tabelle lässt sich je Zeile über Tab zerlegen (173 und 241)', async () => {
        const adapter = makeDiskAdapter(ataSmart);
        await adapter.createNodes([makeNode()]);

        const rows = adapter._states[sid].split('\n').slice(1).map(line => line.split('\t'));
        const byId = Object.fromEntries(rows.map(cols => [cols[0], cols]));
        assert.ok(rows.every(cols => cols.length === 7));
        assert.equal(byId['173'][6], '91');
        assert.equal(byId['241'][6], '23456');
    });

    it('nutzt value, wenn normalized fehlt (ältere Proxmox-Versionen)', async () => {
        const adapter = makeDiskAdapter({
            data: { type: 'ata', attributes: [{ id: '241', name: 'Host_Writes_GiB', value: 253, worst: 253, threshold: 0, raw: '23456' }] },
        });
        await adapter.createNodes([makeNode()]);

        assert.equal(adapter._states[sid], 'ID\tNAME\tVALUE\tWORST\tTHRESH\tFAIL\tRAW\n241\tHost_Writes_GiB\t253\t253\t0\t\t23456');
    });

    it('zeigt FAIL, wenn ein Attribut unter den Schwellwert fällt (FAILING_NOW, In_the_past)', async () => {
        const adapter = makeDiskAdapter({
            data: {
                type: 'ata',
                attributes: [
                    { id: '  5', name: 'Reallocated_Sector_Ct', normalized: 1, worst: 1, threshold: 10, fail: 'FAILING_NOW', raw: '2032' },
                    { id: '190', name: 'Airflow_Temperature_Cel', normalized: 40, worst: 30, threshold: 45, fail: 'In_the_past', raw: '60' },
                ],
            },
        });
        await adapter.createNodes([makeNode()]);

        const rows = adapter._states[sid].split('\n').slice(1).map(line => line.split('\t'));
        assert.deepEqual(rows.map(cols => cols[5]), ['FAILING_NOW', 'In_the_past']);
    });

    it('Grenzfälle: normalized 0 bleibt 0, id als Zahl, text hat Vorrang vor attributes', async () => {
        let adapter = makeDiskAdapter({
            data: { type: 'ata', attributes: [{ id: 9, name: 'Power_On_Hours', normalized: 0, value: 99, worst: 0, threshold: 0, fail: '-', raw: '1' }] },
        });
        await adapter.createNodes([makeNode()]);
        assert.equal(adapter._states[sid], 'ID\tNAME\tVALUE\tWORST\tTHRESH\tFAIL\tRAW\n9\tPower_On_Hours\t0\t0\t0\t-\t1');

        adapter = makeDiskAdapter({ data: { type: 'text', text: 'smartctl text', attributes: ataSmart.data.attributes } });
        await adapter.createNodes([makeNode()]);
        assert.equal(adapter._states[sid], 'smartctl text');
    });

    it('setNodes schreibt die Tabelle nur per setStateChangedAsync', async () => {
        const adapter = makeDiskAdapter(ataSmart);
        adapter.objects['proxmox.0.node_pve'] = { type: 'channel', native: { type: 'node' } };
        const smartCalls = [];
        const origFn = adapter.setStateChangedAsync.bind(adapter);
        adapter.setStateChangedAsync = async (id, val) => {
            if (id === sid) smartCalls.push(val);
            return origFn(id, val);
        };
        adapter.setStateAsync = async () => assert.fail('setStateAsync darf nicht aufgerufen werden');

        await adapter.setNodes([makeNode()]);

        assert.deepEqual(smartCalls, [{ val: ataText, ack: true }]);
    });

    it('NVMe: smart enthält weiterhin den Text von Proxmox', async () => {
        const nvmeText = 'SMART/Health Information (NVMe Log 0x02)\nCritical Warning:                   0x00\nPercentage Used:                    3%\n';
        const adapter = makeDiskAdapter({ data: { type: 'text', health: 'PASSED', text: nvmeText, wearout: 97 } }, { devpath: '/dev/nvme0n1', type: 'nvme' });
        await adapter.createNodes([makeNode()]);

        assert.equal(adapter._states['proxmox.0.node_pve.disk_nvme0n1.smart'], nvmeText);
    });

    it('ohne text und ohne Attribute wird kein smart angelegt', async () => {
        for (const smart of [null, { data: { type: 'ata', health: 'PASSED' } }, { data: { type: 'ata', attributes: [] } }]) {
            const adapter = makeDiskAdapter(smart);
            await adapter.createNodes([makeNode()]);

            assert.equal(adapter.objects[sid], undefined, JSON.stringify(smart));
            assert.equal(adapter._states[sid], undefined);
        }
    });

    it('Disk mit health UNKNOWN: SMART wird nicht abgefragt', async () => {
        let asked = false;
        const adapter = makeDiskAdapter(ataSmart, { health: 'UNKNOWN' });
        adapter.proxmox.getNodeDisksSmart = async () => { asked = true; return ataSmart; };
        await adapter.createNodes([makeNode()]);

        assert.equal(asked, false);
        assert.equal(adapter.objects[sid], undefined);
    });
});
