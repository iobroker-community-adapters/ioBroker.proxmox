'use strict';

/**
 * Ausführliche Tests für src/main.ts – Proxmox ioBroker Adapter
 *
 * Ausführen: node --test test/main.test.js
 */

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

// ─── Adapter-Mock ─────────────────────────────────────────────────────────────

/**
 * Erstellt einen vollständigen ioBroker-Adapter-Mock der alle
 * relevanten API-Methoden als spyable Stubs bereitstellt.
 */
function makeAdapter(configOverrides = {}) {
    const calls   = {};
    const objects = {};
    const states  = {};
    const logs    = { debug: [], info: [], warn: [], error: [] };
    const timers  = [];

    const track = (name, ...args) => {
        calls[name] = calls[name] || [];
        calls[name].push(args);
    };

    const defaultConfig = {
        tableDevices: [
            { enabled: true, realmIp: '10.0.0.1', realmPort: 8006,
              realmUser: 'root', realmPassword: 'secret', realm: 'pam' },
        ],
        requestInterval:              30,
        requestDiskInformation:       false,
        requestCephInformation:       false,
        requestHAInformation:         false,
        requestStorageInformation:    false,
        requestStorageInformationBackup: false,
        newTreeStructure:             false,
    };

    const adapter = {
        namespace: 'proxmox.0',
        config:    { ...defaultConfig, ...configOverrides },
        _calls:    calls,
        _objects:  objects,
        _states:   states,
        _logs:     logs,
        _timers:   timers,

        log: {
            debug: (m) => logs.debug.push(m),
            info:  (m) => logs.info.push(m),
            warn:  (m) => logs.warn.push(m),
            error: (m) => logs.error.push(m),
        },

        // State-Methoden
        setStateAsync: async (id, val) => {
            track('setStateAsync', id, val);
            states[id] = val;
        },
        setStateChangedAsync: async (id, val) => {
            track('setStateChangedAsync', id, val);
            states[id] = val;
        },
        getStateAsync: async (id) => states[id] ?? null,
        getForeignObjectAsync: async (id) => objects[id] ?? null,
        getForeignObjectsAsync: async (pattern, type) => {
            track('getForeignObjectsAsync', pattern, type);
            // Gibt alle Objekte zurück die zum Muster passen
            const prefix = pattern.replace(/\*$/, '');
            const result = {};
            for (const [k, v] of Object.entries(objects)) {
                if (k.startsWith(prefix) && (!type || v.type === type)) result[k] = v;
            }
            return result;
        },

        // Objekt-Methoden
        setObjectNotExistsAsync: async (id, obj) => {
            track('setObjectNotExistsAsync', id, obj);
            if (!objects[id]) objects[id] = obj;
        },
        extendObjectAsync: async (id, obj) => {
            track('extendObjectAsync', id, obj);
            objects[id] = { ...objects[id], ...obj };
        },
        delForeignObjectAsync: async (id, opts) => {
            track('delForeignObjectAsync', id, opts);
            // Rekursiv alle Childs löschen. Die States bleiben absichtlich stehen (#774)
            for (const k of Object.keys(objects)) {
                if (k === id || (opts?.recursive && k.startsWith(`${id}.`))) {
                    delete objects[k];
                }
            }
        },
        delForeignStateAsync: async (id) => {
            track('delForeignStateAsync', id);
            delete states[id];
        },

        // Subscribe
        subscribeForeignStates:  (...a) => track('subscribeForeignStates', ...a),
        subscribeStatesAsync:    async (...a) => track('subscribeStatesAsync', ...a),

        // Timer
        setTimeout: (fn, delay) => {
            const id = timers.length;
            timers.push({ fn, delay, id, cancelled: false });
            track('setTimeout', delay);
            return id;
        },
        clearTimeout: (id) => {
            track('clearTimeout', id);
            if (timers[id]) timers[id].cancelled = true;
        },

        // Lifecycle
        restart: () => track('restart'),
        terminate: (code) => track('terminate', code),
        sendTo: (...a) => track('sendTo', ...a),
    };

    return adapter;
}

/**
 * Erzeugt eine Proxmox-Instanz OHNE echten Adapter-Elternkonstruktor.
 * Wir laden main.js als Funktion und injizieren den Mock.
 */
function makeProxmoxInstance(configOverrides = {}, proxmoxApiMock = null) {
    // main.js exportiert eine Fabrik-Funktion wenn es per require() geladen wird
    // Wir mocken @iobroker/adapter-core
    const adapterCorePath = require.resolve('@iobroker/adapter-core');
    const realAdapterCore = require.cache[adapterCorePath];

    const adapter = makeAdapter(configOverrides);

    // utils.Adapter-Mock: Proxmox erbt davon → wir machen eine flache Klasse
    const FakeAdapter = class {
        constructor() {
            Object.assign(this, adapter);
            this._eventHandlers = {};
        }
        on(event, fn) { this._eventHandlers[event] = fn; }
        emit(event, ...args) {
            if (this._eventHandlers[event]) return this._eventHandlers[event](...args);
        }
    };

    const fakeCore = { Adapter: FakeAdapter };
    require.cache[adapterCorePath] = { exports: fakeCore };

    // main.js neu laden
    const mainPath = require.resolve('../build/main.js');
    delete require.cache[mainPath];
    const mainFactory = require('../build/main.js');

    // Adapter-Core wiederherstellen
    require.cache[adapterCorePath] = realAdapterCore;
    delete require.cache[mainPath];

    // Instanz erzeugen
    const inst = mainFactory({});

    // Alle Adapter-Mock-Methoden auf die Instanz kopieren
    Object.assign(inst, adapter);
    inst._adapter = adapter;

    // ProxmoxUtils-Mock injizieren
    if (proxmoxApiMock) {
        inst.proxmox = proxmoxApiMock;
    }

    return inst;
}

// ─── ProxmoxUtils-Mock Fabrik ─────────────────────────────────────────────────

function makeProxmoxMock(overrides = {}) {
    return {
        nodeURL:            'https://10.0.0.1:8006/api2/json',
        ticket:             async () => {},
        stop:               () => {},
        resetResponseCache: () => {},
        getNodes:           async () => [],
        getNodeStatus:      async () => null,
        getNodeDisks:       async () => [],
        getNodeDisksSmart:  async () => null,
        getCephInformation: async () => null,
        getHAStatusInformation: async () => null,
        getClusterResources: async () => [],
        getResourceStatus:   async () => ({}),
        getStorageStatus:    async () => ({}),
        getBackupStatus:     async () => [],
        qemuStart:           async () => ({ data: 'UPID:...' }),
        qemuStop:            async () => ({ data: 'UPID:...' }),
        qemuShutdown:        async () => ({ data: 'UPID:...' }),
        qemuReset:           async () => ({ data: 'UPID:...' }),
        qemuSuspend:         async () => ({ data: 'UPID:...' }),
        qemuResume:          async () => ({ data: 'UPID:...' }),
        qemuReboot:          async () => ({ data: 'UPID:...' }),
        nodeShutdown:        async () => ({ data: 'UPID:...' }),
        nodeReboot:          async () => ({ data: 'UPID:...' }),
        ...overrides,
    };
}

/**
 * Hängt einen ProxmoxUtils-Mock so ein, wie es onReady() mit echten Instanzen tut.
 */
function useProxmoxMock(inst, mock) {
    inst.proxmox = mock;
    inst.proxmoxInstances = [mock];
    return mock;
}

// ═════════════════════════════════════════════════════════════════════════════
// TESTS
// ═════════════════════════════════════════════════════════════════════════════

// ─── initConfig ───────────────────────────────────────────────────────────────

describe('initConfig()', () => {
    it('gibt false zurück wenn tableDevices leer', async () => {
        const inst = makeProxmoxInstance({ tableDevices: [] });
        const result = await inst.initConfig();
        assert.equal(result, false);
    });

    it('gibt true zurück bei gültiger Konfiguration', async () => {
        const inst = makeProxmoxInstance();
        const result = await inst.initConfig();
        assert.equal(result, true);
    });

    it('fügt nur aktivierte Geräte zur nodesList hinzu', async () => {
        const inst = makeProxmoxInstance({
            tableDevices: [
                { enabled: true,  realmIp: '1.1.1.1', realmPort: 8006, realmUser: 'root', realmPassword: 'pw', realm: 'pam' },
                { enabled: false, realmIp: '2.2.2.2', realmPort: 8006, realmUser: 'root', realmPassword: 'pw', realm: 'pam' },
                { enabled: true,  realmIp: '3.3.3.3', realmPort: 8006, realmUser: 'admin', realmPassword: 'pw2', realm: 'ldap' },
            ],
        });
        await inst.initConfig();
        assert.equal(inst.nodesList.length, 2);
        assert.equal(inst.nodesList[0].realmIp, '1.1.1.1');
        assert.equal(inst.nodesList[1].realmIp, '3.3.3.3');
    });

    it('korrigiert requestInterval < 5 auf 5', async () => {
        const inst = makeProxmoxInstance({ requestInterval: 2 });
        await inst.initConfig();
        assert.equal(inst.config.requestInterval, 5);
    });

    it('lässt requestInterval >= 5 unverändert', async () => {
        const inst = makeProxmoxInstance({ requestInterval: 60 });
        await inst.initConfig();
        assert.equal(inst.config.requestInterval, 60);
    });

    it('loggt info wenn Intervall korrigiert wird', async () => {
        const inst = makeProxmoxInstance({ requestInterval: 3 });
        await inst.initConfig();
        assert.ok(inst._logs.info.some(m => m.includes('5s')));
    });

    it('mappt alle Felder eines nodeDevice korrekt', async () => {
        const inst = makeProxmoxInstance({
            tableDevices: [
                { enabled: true, realmIp: '192.168.1.5', realmPort: 8007,
                  realmUser: 'admin', realmPassword: 'geheim', realm: 'ldap' },
            ],
        });
        await inst.initConfig();
        const node = inst.nodesList[0];
        assert.equal(node.realmIp,       '192.168.1.5');
        assert.equal(node.realmPort,     8007);
        assert.equal(node.realmUser,     'admin');
        assert.equal(node.realmPassword, 'geheim');
        assert.equal(node.realm,         'ldap');
    });
});

// ─── parseNotificationInfo ────────────────────────────────────────────────────

describe('parseNotificationInfo()', () => {
    let inst;
    beforeEach(() => { inst = makeProxmoxInstance(); });

    it('gibt null-Felder zurück bei nicht-String-Eingabe', async () => {
        for (const val of [null, undefined, 42, {}, []]) {
            const r = await inst.parseNotificationInfo(val);
            assert.equal(r.severity,  null);
            assert.equal(r.title,     null);
            assert.equal(r.message,   null);
            assert.equal(r.timestamp, null);
        }
    });

    it('gibt message zurück wenn kein Trenner vorhanden', async () => {
        const r = await inst.parseNotificationInfo('Einfache Nachricht ohne Trenner');
        assert.equal(r.severity,  null);
        assert.equal(r.title,     null);
        assert.equal(r.message,   'Einfache Nachricht ohne Trenner');
        assert.equal(r.timestamp, null);
    });

    it('parst vollständiges Format: severity***title***message***timestamp', async () => {
        const r = await inst.parseNotificationInfo('warning*** Backup failed ***Disk full on pve1***1700000000');
        assert.equal(r.severity,  'warning');
        assert.equal(r.title,     'Backup failed');
        assert.ok(r.message.includes('Disk full'));
        assert.equal(r.timestamp, 1700000000);
    });

    it('gibt null für timestamp zurück wenn nicht numerisch', async () => {
        const r = await inst.parseNotificationInfo('error***Titel***Meldung***kein-timestamp');
        assert.equal(r.timestamp, null);
    });

    it('gibt message zurück und severity=null wenn nur ein Trenner vorhanden', async () => {
        const r = await inst.parseNotificationInfo('info***Rest der Nachricht');
        // firstSep === lastSep → ungültiges Format → severity bleibt null
        assert.equal(r.severity, null);
        assert.equal(r.title,    null);
        assert.ok(r.message.length > 0);
    });

    it('trimmt Whitespace von severity und title', async () => {
        const r = await inst.parseNotificationInfo('  critical  ***  My Title  ***body***1234');
        assert.equal(r.severity, 'critical');
        assert.equal(r.title,    'My Title');
    });

    it('entfernt \\r aus message', async () => {
        const r = await inst.parseNotificationInfo('sev***title***line1\r\nline2***9999');
        assert.ok(!r.message?.includes('\r'), 'message enthält noch \\r');
    });
});

// ─── createCustomState ────────────────────────────────────────────────────────

describe('createCustomState()', () => {
    let inst;
    beforeEach(() => { inst = makeProxmoxInstance(); });

    const cases = [
        { type: 'time',        unit: 'sec.',  jsType: 'number', val: 3600  },
        { type: 'size',        unit: 'MiB',   jsType: 'number', val: 1024  },
        { type: 'sizeb',       unit: 'byte',  jsType: 'number', val: 65536 },
        { type: 'level',       unit: '%',     jsType: 'number', val: 75.5  },
        { type: 'default_num', unit: undefined, jsType: 'number', val: 42  },
        { type: 'text',        unit: undefined, jsType: 'string', val: 'ok' },
    ];

    for (const { type, unit, jsType, val } of cases) {
        it(`erstellt Objekt und setzt State für Typ "${type}"`, async () => {
            await inst.createCustomState('proxmox.0.node_pve', `test_${type}`, type, val);

            // Objekt wurde angelegt
            const objCalls = inst._calls['setObjectNotExistsAsync'] || [];
            const objCall  = objCalls.find(c => c[0].includes(`test_${type}`));
            assert.ok(objCall, `setObjectNotExistsAsync nicht aufgerufen für ${type}`);
            assert.equal(objCall[1].common.type, jsType);
            if (unit) assert.equal(objCall[1].common.unit, unit);

            // State wurde gesetzt
            const stateCalls = inst._calls['setStateChangedAsync'] || [];
            const stateCall  = stateCalls.find(c => c[0].includes(`test_${type}`));
            assert.ok(stateCall, `setStateChangedAsync nicht aufgerufen für ${type}`);
            assert.equal(stateCall[1].val, val);
            assert.equal(stateCall[1].ack, true);
        });
    }

    it('loggt warn und macht nichts bei unbekanntem Typ', async () => {
        await inst.createCustomState('proxmox.0.node_pve', 'x', 'unbekannt', 1);
        assert.ok(inst._logs.warn.some(m => m.includes('unknown type')));
        assert.equal((inst._calls['setObjectNotExistsAsync'] || []).length, 0);
        assert.equal((inst._calls['setStateChangedAsync'] || []).length, 0);
    });

    it('legt die Zwischenebenen vor dem State als Ordner an', async () => {
        await inst.createCustomState('proxmox.0.node_pve', 'memory.used', 'size', 1);
        const objCalls = inst._calls['setObjectNotExistsAsync'];
        assert.deepEqual(
            objCalls.map(([id, obj]) => [id, obj.type]),
            [
                // kein Channel: getNodes() würde ihn beim nächsten Start als veraltet löschen
                ['proxmox.0.node_pve.memory', 'folder'],
                ['proxmox.0.node_pve.memory.used', 'state'],
            ],
        );
    });

    it('setzt role immer auf "value"', async () => {
        await inst.createCustomState('proxmox.0.node_pve', 'mystate', 'level', 50);
        const obj = inst._calls['setObjectNotExistsAsync'][0][1];
        assert.equal(obj.common.role, 'value');
    });

    it('setzt read=true und write=false', async () => {
        await inst.createCustomState('proxmox.0.node_pve', 'mystate', 'text', 'ok');
        const obj = inst._calls['setObjectNotExistsAsync'][0][1];
        assert.equal(obj.common.read,  true);
        assert.equal(obj.common.write, false);
    });
});

// ─── onUnload ─────────────────────────────────────────────────────────────────

describe('onUnload()', () => {
    it('ruft callback auf', async () => {
        const inst = makeProxmoxInstance();
        inst.proxmoxInstances = [];
        inst.objects = {};
        let called = false;
        await new Promise(resolve => inst.onUnload(() => { called = true; resolve(); }));
        assert.equal(called, true);
    });

    it('ruft proxmox.stop() auf wenn proxmox vorhanden', async () => {
        const inst = makeProxmoxInstance();
        let stopped = false;
        const mockProxmox = makeProxmoxMock({ stop: () => { stopped = true; } });
        inst.proxmox = mockProxmox;
        inst.proxmoxInstances = [mockProxmox];
        inst.objects = {};
        await new Promise(resolve => inst.onUnload(resolve));
        assert.equal(stopped, true);
    });

    it('löscht requestInterval wenn gesetzt', async () => {
        const inst = makeProxmoxInstance();
        inst.proxmoxInstances = [];
        inst.objects = {};
        inst.requestInterval = 42;
        await new Promise(resolve => inst.onUnload(resolve));
        assert.ok((inst._calls['clearTimeout'] || []).some(c => c[0] === 42));
    });

    it('ruft callback auch bei Exception auf', async () => {
        const inst = makeProxmoxInstance();
        inst.proxmoxInstances = [{ stop: () => { throw new Error('crash'); } }];
        inst.objects = {};
        let called = false;
        // Exception im try-Block → catch → callback()
        inst.onUnload(() => { called = true; });
        assert.equal(called, true);
    });

    it('setzt info.connection auf false beim Stopp', async () => {
        const inst = makeProxmoxInstance();
        inst.proxmoxInstances = [];
        inst.objects = {};
        await new Promise(resolve => inst.onUnload(resolve));
        const calls = inst._calls['setStateAsync'] || [];
        assert.ok(
            calls.some(c => c[0] === 'info.connection' && c[1]?.val === false),
            'info.connection soll auf false gesetzt werden'
        );
        assert.ok(
            calls.some(c => c[0] === 'info.unreachable' && c[1]?.val === true),
            'info.unreachable soll auf true gesetzt werden'
        );
    });

    it('setzt available=false für alle qemu/lxc-Objekte beim Stopp', async () => {
        const inst = makeProxmoxInstance();
        inst.proxmoxInstances = [];
        inst.objects = {
            'proxmox.0.qemu_myvm':  { type: 'channel', native: { type: 'qemu' } },
            'proxmox.0.lxc_myct':   { type: 'channel', native: { type: 'lxc'  } },
            'proxmox.0.node_pve':    { type: 'channel', native: { type: 'node' } },
        };
        await new Promise(resolve => inst.onUnload(resolve));
        const calls = inst._calls['setStateAsync'] || [];
        assert.ok(calls.some(c => c[0].includes('qemu_myvm.available') && c[1]?.val === false));
        assert.ok(calls.some(c => c[0].includes('lxc_myct.available')  && c[1]?.val === false));
        // Node soll NICHT auf available=false gesetzt werden
        assert.ok(!calls.some(c => c[0].includes('node_pve.available')));
    });

    it('setzt available NICHT für node/storage/ceph/ha Objekte', async () => {
        const inst = makeProxmoxInstance();
        inst.proxmoxInstances = [];
        inst.objects = {
            'proxmox.0.node_pve':      { type: 'channel', native: { type: 'node'    } },
            'proxmox.0.storage_local': { type: 'channel', native: { type: 'storage' } },
            'proxmox.0.ceph':          { type: 'channel', native: {}                  },
        };
        await new Promise(resolve => inst.onUnload(resolve));
        const calls = inst._calls['setStateAsync'] || [];
        const availableCalls = calls.filter(c => String(c[0]).includes('.available'));
        assert.equal(availableCalls.length, 0, 'Keine available-States für node/storage/ceph');
    });
});

// ─── onStateChange ────────────────────────────────────────────────────────────

describe('onStateChange()', () => {
    it('ignoriert States mit ack=true', async () => {
        const inst = makeProxmoxInstance();
        inst.proxmox = makeProxmoxMock();
        await inst.onStateChange('proxmox.0.qemu_vm1.start', { val: true, ack: true });
        assert.equal((inst._calls['sendTo'] || []).length, 0);
    });

    it('ignoriert State=null', async () => {
        const inst = makeProxmoxInstance();
        inst.proxmox = makeProxmoxMock();
        await inst.onStateChange('proxmox.0.qemu_vm1.start', null);
        // Kein Fehler, kein Aufruf
        assert.equal((inst._calls['setTimeout'] || []).length, 0);
    });

    describe('qemu/lxc Aktionen', () => {
        const vmActions = ['start', 'stop', 'shutdown', 'reset', 'suspend', 'resume', 'reboot'];

        for (const cmd of vmActions) {
            it(`ruft qemu${cmd.charAt(0).toUpperCase() + cmd.slice(1)}() für Kommando "${cmd}" auf`, async () => {
                const inst = makeProxmoxInstance();
                let called = false;
                const mock = makeProxmoxMock({
                    [`qemu${cmd.charAt(0).toUpperCase() + cmd.slice(1)}`]: async () => {
                        called = true;
                        return { data: 'UPID' };
                    },
                });
                inst.proxmox = mock;

                inst._objects['proxmox.0.qemu_vm1'] = {
                    native: { type: 'qemu', node: 'pve', vmid: 100 },
                };
                inst.getForeignObjectAsync = async () => ({
                    native: { type: 'qemu', node: 'pve', vmid: 100 },
                });

                const id = `proxmox.0.qemu_vm1.${cmd}`;
                await inst.onStateChange(id, { val: true, ack: false });

                assert.equal(called, true, `qemu${cmd} wurde nicht aufgerufen`);
            });
        }

        it('loggt warn wenn qemu-Aktion fehlschlägt', async () => {
            const inst = makeProxmoxInstance();
            inst.proxmox = makeProxmoxMock({
                qemuStart: async () => { throw new Error('Proxmox unreachable'); },
            });
            inst.getForeignObjectAsync = async () => ({
                native: { type: 'qemu', node: 'pve', vmid: 100 },
            });
            inst.sendRequest = async () => {};

            await inst.onStateChange('proxmox.0.qemu_vm1.start', { val: true, ack: false });
            assert.ok(inst._logs.warn.some(m => m.includes('Unable to execute')));
        });

        it('ignoriert unbekannte Kommandos ohne Fehler', async () => {
            const inst = makeProxmoxInstance();
            inst.proxmox = makeProxmoxMock();
            inst.getForeignObjectAsync = async () => ({
                native: { type: 'qemu', node: 'pve', vmid: 100 },
            });
            // "unbekannt" ist kein gültiges Kommando
            await inst.onStateChange('proxmox.0.qemu_vm1.unbekannt', { val: true, ack: false });
            assert.equal(inst._logs.warn.length, 0);
        });
    });

    describe('node Aktionen', () => {
        for (const cmd of ['shutdown', 'reboot']) {
            it(`ruft node${cmd.charAt(0).toUpperCase() + cmd.slice(1)}() für Kommando "${cmd}" auf`, async () => {
                const inst = makeProxmoxInstance();
                let called = false;
                const mock = makeProxmoxMock({
                    [`node${cmd.charAt(0).toUpperCase() + cmd.slice(1)}`]: async () => {
                        called = true;
                        return { data: 'UPID' };
                    },
                });
                inst.proxmox = mock;
                inst.getForeignObjectAsync = async () => ({
                    native: { type: 'node', node: 'pve' },
                });

                await inst.onStateChange(`proxmox.0.node_pve.${cmd}`, { val: true, ack: false });
                assert.equal(called, true);
            });
        }
    });

    describe('webhookNotification', () => {
        it('verarbeitet gültige Webhook-Notification', async () => {
            const inst = makeProxmoxInstance();
            inst.getForeignObjectAsync = async () => null;
            inst.parseNotificationInfo = async () => ({ severity: 'info', title: 'Test', message: 'ok', timestamp: 1234 });

            await inst.onStateChange('proxmox.0.info.webhookNotification',
                { val: 'info***Test***ok***1234', ack: false });

            const calls = inst._calls['setStateAsync'] || [];
            assert.ok(calls.some(c => c[0].includes('webhookNotificationArray')));
        });

        it('setzt webhookNotificationArray auf [] bei Parse-Fehler', async () => {
            const inst = makeProxmoxInstance();
            inst.getForeignObjectAsync = async () => null;
            inst.parseNotificationInfo = async () => { throw new Error('parse failed'); };

            await inst.onStateChange('proxmox.0.info.webhookNotification',
                { val: 'kaputt', ack: false });

            const calls = inst._calls['setStateAsync'] || [];
            const arrayCall = calls.find(c => c[0].includes('webhookNotificationArray'));
            assert.ok(arrayCall);
            assert.equal(arrayCall[1].val, '[]');
        });
    });
});

// ─── readObjects ──────────────────────────────────────────────────────────────

describe('readObjects()', () => {
    it('füllt this.objects aus getForeignObjectsAsync', async () => {
        const inst = makeProxmoxInstance();
        inst._objects['proxmox.0.node_pve'] = { type: 'channel', common: { name: 'pve' }, native: {} };
        inst.getForeignObjectsAsync = async () => ({
            'proxmox.0.node_pve': { type: 'channel', common: { name: 'pve' }, native: {} },
        });

        await inst.readObjects();
        assert.ok(inst.objects['proxmox.0.node_pve']);
    });

    it('loggt error ohne crash bei Exception', async () => {
        const inst = makeProxmoxInstance();
        inst.getForeignObjectsAsync = async () => { throw new Error('DB error'); };
        await inst.readObjects(); // soll nicht werfen
        assert.ok(inst._logs.error.length > 0);
    });
});

// ─── sendRequest ──────────────────────────────────────────────────────────────

describe('sendRequest()', () => {
    it('setzt info.lastUpdate im Timer-Callback', async () => {
        const inst = makeProxmoxInstance();
        useProxmoxMock(inst, makeProxmoxMock());
        inst.config.requestInterval = 60;

        inst.sendRequest(999999);
        assert.equal((inst._calls['setStateAsync'] || []).length, 0, 'vor dem Timer noch nichts setzen');

        await inst._timers.find(t => t.delay === 999999).fn();

        const calls = inst._calls['setStateAsync'] || [];
        assert.ok(calls.some(c => c[0] === 'info.lastUpdate'));
    });

    it('löscht vorherigen requestInterval', async () => {
        const inst = makeProxmoxInstance();
        inst.proxmox = makeProxmoxMock();
        inst.requestInterval = 7;

        await inst.sendRequest(999999);

        assert.ok((inst._calls['clearTimeout'] || []).some(c => c[0] === 7));
    });

    it('nutzt config.requestInterval als Delay wenn kein Argument übergeben', async () => {
        const inst = makeProxmoxInstance({ requestInterval: 15 });
        inst.proxmox = makeProxmoxMock();

        await inst.sendRequest(undefined);

        const timeoutCalls = inst._calls['setTimeout'] || [];
        assert.ok(timeoutCalls.some(c => c[0] === 15000), `Kein setTimeout mit 15000ms`);
    });

    it('nutzt übergebenen Delay', async () => {
        const inst = makeProxmoxInstance();
        inst.proxmox = makeProxmoxMock();

        await inst.sendRequest(1234);

        const timeoutCalls = inst._calls['setTimeout'] || [];
        assert.ok(timeoutCalls.some(c => c[0] === 1234));
    });
});

// ─── onMessage (cleanup) ──────────────────────────────────────────────────────

describe('onMessage() – cleanup', () => {
    it('io-package.json aktiviert die Messagebox', () => {
        // Ohne common.messagebox abonniert der Controller keine Nachrichten: Der Cleanup-Button
        // im Admin bliebe ohne Antwort, obwohl onMessage() implementiert ist.
        assert.equal(require('../io-package.json').common.messagebox, true);
    });

    it('macht nichts bei msg ohne command', async () => {
        const inst = makeProxmoxInstance();
        await inst.onMessage({});
        await inst.onMessage(null);
        assert.equal((inst._calls['sendTo'] || []).length, 0);
    });

    it('gibt error zurück wenn proxmox nicht initialisiert', async () => {
        const inst = makeProxmoxInstance();
        inst.proxmox = null;
        let response = null;
        inst.sendTo = (from, cmd, data) => { response = data; };

        await inst.onMessage({ command: 'cleanup', from: 'admin.0', callback: true });
        assert.equal(response?.result, 'error');
        assert.ok(response?.error?.includes('nicht initialisiert'));
    });

    it('löscht verwaiste qemu/lxc-Channels und gibt ok zurück', async () => {
        const inst = makeProxmoxInstance();
        useProxmoxMock(inst, makeProxmoxMock({
            getClusterResources: async () => [
                { type: 'qemu', name: 'vm-existing', node: 'pve', vmid: 100, status: 'running' },
            ],
        }));

        // Vorhandene Channels: einer aktiv, einer veraltet
        inst.getForeignObjectsAsync = async () => ({
            'proxmox.0.qemu_vm-existing': { type: 'channel', native: { type: 'qemu' } },
            'proxmox.0.qemu_old-vm':      { type: 'channel', native: { type: 'qemu' } },
        });
        inst.objects = {
            'proxmox.0.qemu_vm-existing': { type: 'channel', native: { type: 'qemu' } },
            'proxmox.0.qemu_old-vm':      { type: 'channel', native: { type: 'qemu' } },
        };

        let deleted = 0;
        inst.delForeignObjectAsync = async () => { deleted++; };
        inst.restart = () => {};

        let response = null;
        inst.sendTo = (from, cmd, data) => { response = data; };

        await inst.onMessage({ command: 'cleanup', from: 'admin.0', callback: true });

        assert.equal(response?.result, 'ok');
        assert.equal(response?.deleted, 1);
        assert.equal(deleted, 1);
    });

    it('behält die IDs mit VMID von Maschinen mit gleichem Namen (#702)', async () => {
        const inst = makeProxmoxInstance();
        useProxmoxMock(inst, makeProxmoxMock({
            getClusterResources: async () => [
                { type: 'lxc', name: 'iobroker', node: 'pve', vmid: 113, status: 'running' },
                { type: 'lxc', name: 'iobroker', node: 'pve', vmid: 120, status: 'running' },
            ],
        }));

        const channels = {
            'proxmox.0.lxc_iobroker_113': { type: 'channel', native: { type: 'lxc' } },
            'proxmox.0.lxc_iobroker_120': { type: 'channel', native: { type: 'lxc' } },
        };
        inst.getForeignObjectsAsync = async () => channels;
        inst.objects = { ...channels };

        let deleted = 0;
        inst.delForeignObjectAsync = async () => { deleted++; };
        inst.restart = () => {};

        let response = null;
        inst.sendTo = (from, cmd, data) => { response = data; };

        await inst.onMessage({ command: 'cleanup', from: 'admin.0', callback: true });

        assert.equal(response?.result, 'ok');
        assert.equal(deleted, 0);
    });

    it('gibt ok mit deleted=0 zurück wenn alles aktuell', async () => {
        const inst = makeProxmoxInstance();
        useProxmoxMock(inst, makeProxmoxMock({
            getClusterResources: async () => [
                { type: 'qemu', name: 'myvm', node: 'pve', vmid: 100, status: 'running' },
            ],
        }));
        inst.getForeignObjectsAsync = async () => ({
            'proxmox.0.qemu_myvm': { type: 'channel', native: { type: 'qemu' } },
        });
        inst.objects = { 'proxmox.0.qemu_myvm': { type: 'channel', native: { type: 'qemu' } } };

        let response = null;
        inst.sendTo = (from, cmd, data) => { response = data; };

        await inst.onMessage({ command: 'cleanup', from: 'admin.0', callback: true });

        assert.equal(response?.result, 'ok');
        assert.equal(response?.deleted, 0);
    });

    it('ignoriert node/storage/ceph/ha Channels beim Cleanup', async () => {
        const inst = makeProxmoxInstance();
        useProxmoxMock(inst, makeProxmoxMock({
            getClusterResources: async () => [
                { type: 'qemu', name: 'live', node: 'pve', vmid: 100, status: 'running' },
            ],
        }));
        inst.getForeignObjectsAsync = async () => ({
            'proxmox.0.node_pve':          { type: 'channel', native: { type: 'node' } },
            'proxmox.0.storage_local':     { type: 'channel', native: { type: 'storage' } },
            'proxmox.0.ceph':              { type: 'channel', native: {} },
        });
        inst.objects = {};

        let deleted = 0;
        inst.delForeignObjectAsync = async () => { deleted++; };

        let response = null;
        inst.sendTo = (from, cmd, data) => { response = data; };

        await inst.onMessage({ command: 'cleanup', from: 'admin.0', callback: true });

        assert.equal(response?.result, 'ok');
        assert.equal(deleted, 0, 'node/storage/ceph sollen nicht gelöscht werden');
    });

    it('startet Adapter neu wenn Channels gelöscht wurden', async () => {
        const inst = makeProxmoxInstance();
        useProxmoxMock(inst, makeProxmoxMock({
            getClusterResources: async () => [
                { type: 'qemu', name: 'live', node: 'pve', vmid: 100, status: 'running' },
            ],
        }));
        inst.getForeignObjectsAsync = async () => ({
            'proxmox.0.qemu_zombie': { type: 'channel', native: { type: 'qemu' } },
        });
        inst.objects = { 'proxmox.0.qemu_zombie': { type: 'channel', native: { type: 'qemu' } } };
        inst.delForeignObjectAsync = async () => {};
        inst.sendTo = () => {};

        await inst.onMessage({ command: 'cleanup', from: 'admin.0', callback: true });

        assert.equal((inst._calls['restart'] || []).length, 0, 'erst nach dem Delay neu starten');
        inst._timers.find(t => t.delay === 1500).fn();
        assert.ok((inst._calls['restart'] || []).length > 0, 'restart() soll aufgerufen werden');
    });

    it('startet Adapter NICHT neu wenn nichts gelöscht wurde', async () => {
        const inst = makeProxmoxInstance();
        useProxmoxMock(inst, makeProxmoxMock({
            getClusterResources: async () => [
                { type: 'qemu', name: 'live', node: 'pve', vmid: 100, status: 'running' },
            ],
        }));
        inst.getForeignObjectsAsync = async () => ({});
        inst.objects = {};
        inst.sendTo = () => {};

        await inst.onMessage({ command: 'cleanup', from: 'admin.0', callback: true });

        assert.ok(!inst._timers.some(t => t.delay === 1500), 'kein verzögerter Neustart geplant');
        assert.equal((inst._calls['restart'] || []).length, 0);
    });

    it('sendet kein sendTo wenn kein callback gesetzt', async () => {
        const inst = makeProxmoxInstance();
        useProxmoxMock(inst, makeProxmoxMock({
            getClusterResources: async () => [
                { type: 'qemu', name: 'live', node: 'pve', vmid: 100, status: 'running' },
            ],
        }));
        inst.getForeignObjectsAsync = async () => ({});
        inst.objects = {};

        let called = false;
        inst.sendTo = () => { called = true; };

        await inst.onMessage({ command: 'cleanup', from: 'admin.0' }); // kein callback
        assert.equal(called, false);
    });

    it('gibt error zurück wenn keine Instanz Ressourcen liefert', async () => {
        const inst = makeProxmoxInstance();
        useProxmoxMock(inst, makeProxmoxMock({
            getClusterResources: async () => { throw new Error('API down'); },
        }));

        let response = null;
        inst.sendTo = (from, cmd, data) => { response = data; };

        await inst.onMessage({ command: 'cleanup', from: 'admin.0', callback: true });

        assert.equal(response?.result, 'error');
        assert.ok(response?.error?.includes('Keine Ressourcen'));
        assert.ok(inst._logs.warn.some(m => m.includes('API down')), 'Instanzfehler soll geloggt werden');
    });

    it('berücksichtigt newTreeStructure bei Namensbildung', async () => {
        const inst = makeProxmoxInstance({ newTreeStructure: true });
        useProxmoxMock(inst, makeProxmoxMock({
            getClusterResources: async () => [
                { type: 'qemu', name: 'myvm', node: 'pve', vmid: 100, status: 'running' },
            ],
        }));
        // Mit newTreeStructure ist der Pfad qemu.myvm statt qemu_myvm
        inst.getForeignObjectsAsync = async () => ({
            'proxmox.0.qemu.myvm':     { type: 'channel', native: { type: 'qemu' } },
            'proxmox.0.qemu.old-vm':   { type: 'channel', native: { type: 'qemu' } },
        });
        inst.objects = {
            'proxmox.0.qemu.myvm':     { type: 'channel', native: { type: 'qemu' } },
            'proxmox.0.qemu.old-vm':   { type: 'channel', native: { type: 'qemu' } },
        };

        let deleted = 0;
        inst.delForeignObjectAsync = async () => { deleted++; };
        inst.restart = () => {};

        let response = null;
        inst.sendTo = (from, cmd, data) => { response = data; };

        await inst.onMessage({ command: 'cleanup', from: 'admin.0', callback: true });

        assert.equal(response?.deleted, 1, 'old-vm soll gelöscht werden');
    });
});

// ─── onMessage (Listen der devices-Widgets) ───────────────────────────────────

describe('onMessage() – getMachines / getNodes', () => {
    const CHANNELS = {
        'proxmox.0.qemu_web':  { type: 'channel', common: { name: 'web' }, native: { type: 'qemu' } },
        'proxmox.0.lxc_db':    { type: 'channel', common: { name: 'db' }, native: { type: 'lxc' } },
        'proxmox.0.node_pve':  { type: 'channel', common: { name: 'pve' }, native: { type: 'node' } },
        'proxmox.0.storage_local': { type: 'channel', common: { name: 'local' }, native: { type: 'storage' } },
    };

    async function ask(command, withCallback = true) {
        const inst = makeProxmoxInstance();
        inst.getForeignObjectsAsync = async () => CHANNELS;
        const sent = [];
        inst.sendTo = (...args) => sent.push(args);
        await inst.onMessage({ command, from: 'system.adapter.admin.0', callback: withCallback ? { id: 1 } : undefined });
        return { inst, sent };
    }

    it('getMachines antwortet mit den VMs und Containern', async () => {
        const { sent } = await ask('getMachines');
        assert.equal(sent.length, 1);
        const [to, command, list, callback] = sent[0];
        assert.equal(to, 'system.adapter.admin.0');
        assert.equal(command, 'getMachines');
        assert.deepEqual(callback, { id: 1 });
        assert.deepEqual(list.map(o => o.value), ['proxmox.0.lxc_db', 'proxmox.0.qemu_web']);
    });

    it('getNodes antwortet nur mit den Nodes', async () => {
        const { sent } = await ask('getNodes');
        assert.deepEqual(sent[0][2].map(o => o.value), ['proxmox.0.node_pve']);
    });

    it('antwortet ohne callback nicht', async () => {
        const { sent } = await ask('getMachines', false);
        assert.equal(sent.length, 0);
    });

    it('antwortet mit einer leeren Liste, wenn die Objekte nicht lesbar sind', async () => {
        const inst = makeProxmoxInstance();
        inst.getForeignObjectsAsync = async () => { throw new Error('DB closed'); };
        const sent = [];
        inst.sendTo = (...args) => sent.push(args);
        await inst.onMessage({ command: 'getNodes', from: 'system.adapter.admin.0', callback: { id: 2 } });
        assert.deepEqual(sent[0][2], []);
        assert.ok(inst._logs.warn.some(m => m.includes('DB closed')));
    });
});

// ─── createNodes ──────────────────────────────────────────────────────────────

describe('createNodes()', () => {
    it('erstellt Channel-Objekt für neuen Node', async () => {
        const inst = makeProxmoxInstance();
        inst.proxmox = makeProxmoxMock();
        inst.objects = {};

        await inst.createNodes([
            { node: 'pve', type: 'node', status: 'offline' },
        ]);

        assert.ok(inst._objects['proxmox.0.node_pve'],
            'Channel-Objekt für node_pve soll angelegt werden');
    });

    it('legt shutdown und reboot States an', async () => {
        const inst = makeProxmoxInstance();
        inst.proxmox = makeProxmoxMock();
        inst.objects = {};

        await inst.createNodes([{ node: 'pve', type: 'node', status: 'offline' }]);

        assert.ok(inst._objects['proxmox.0.node_pve.shutdown']);
        assert.ok(inst._objects['proxmox.0.node_pve.reboot']);
    });

    it('legt status State an und setzt ihn', async () => {
        const inst = makeProxmoxInstance();
        inst.proxmox = makeProxmoxMock();
        inst.objects = {};

        await inst.createNodes([{ node: 'pve', type: 'node', status: 'online' }]);

        const calls = inst._calls['setStateChangedAsync'] || [];
        assert.ok(calls.some(c => c[0].includes('.status') && c[1].val === 'online'));
    });

    it('fragt NodeStatus bei online-Node ab', async () => {
        const inst = makeProxmoxInstance();
        let nodeStatusCalled = false;
        inst.proxmox = makeProxmoxMock({
            getNodeStatus: async () => {
                nodeStatusCalled = true;
                return { uptime: 3600, wait: 0.01,
                    memory: { used: 1024*1024*1024, total: 4*1024*1024*1024, free: 3*1024*1024*1024 },
                    loadavg: ['0.5', '0.3', '0.2'],
                    swap: { used: 0, free: 1024*1024*1024, total: 1024*1024*1024 } };
            },
        });
        inst.objects = {};

        await inst.createNodes([{ node: 'pve', type: 'node', status: 'online', cpu: 0.1, maxcpu: 4 }]);
        assert.equal(nodeStatusCalled, true);
    });

    it('fragt bei offline-Node keinen NodeStatus ab', async () => {
        const inst = makeProxmoxInstance();
        let nodeStatusCalled = false;
        inst.proxmox = makeProxmoxMock({
            getNodeStatus: async () => { nodeStatusCalled = true; return {}; },
        });
        inst.objects = {};

        await inst.createNodes([{ node: 'pve', type: 'node', status: 'offline' }]);
        assert.equal(nodeStatusCalled, false);
    });
});

// ─── setNodes ─────────────────────────────────────────────────────────────────

describe('setNodes()', () => {
    it('setzt status State für jeden Node', async () => {
        const inst = makeProxmoxInstance();
        inst.proxmox = makeProxmoxMock({ getNodeStatus: async () => ({
            uptime: 100, wait: 0,
            memory: { used: 512, total: 1024, free: 512 },
            loadavg: ['0', '0', '0'],
            swap: { used: 0, free: 0, total: 0 },
        }) });
        inst.objects = { 'proxmox.0.node_pve': {} };

        await inst.setNodes([{ node: 'pve', type: 'node', status: 'online', cpu: 0.2, maxcpu: 4 }]);

        const calls = inst._calls['setStateChangedAsync'] || [];
        assert.ok(calls.some(c => c[0].includes('node_pve.status')));
    });

    it('startet Adapter-Neustart bei neuem Node', async () => {
        const inst = makeProxmoxInstance();
        inst.proxmox = makeProxmoxMock();
        inst.objects = {}; // node_newnode ist NICHT bekannt

        await inst.setNodes([{ node: 'newnode', type: 'node', status: 'online', cpu: 0 }]);

        assert.ok((inst._calls['restart'] || []).length > 0);
    });

    it('setzt offline-Status korrekt', async () => {
        const inst = makeProxmoxInstance();
        inst.proxmox = makeProxmoxMock();
        inst.objects = { 'proxmox.0.node_pve': {} };

        await inst.setNodes([{ node: 'pve', type: 'node', status: 'offline' }]);

        const calls = inst._calls['setStateChangedAsync'] || [];
        assert.ok(calls.some(c => c[0].includes('node_pve.status') && c[1].val === 'offline'));
    });
});

// ─── setMachines – VM/LXC ─────────────────────────────────────────────────────

describe('setMachines() – qemu/lxc', () => {
    it('setzt status State für laufende VM', async () => {
        const inst = makeProxmoxInstance();
        inst.proxmox = makeProxmoxMock({
            getClusterResources: async () => [
                { type: 'qemu', name: 'myvm', node: 'pve', vmid: 100, status: 'running' },
            ],
            getResourceStatus: async () => ({
                name: 'myvm', status: 'running', cpu: 0.1, mem: 512, maxmem: 2048,
                disk: 10, maxdisk: 50, uptime: 3600, pid: 1234, vmid: 100, type: 'qemu',
            }),
        });
        inst.objects = { 'proxmox.0.qemu_myvm': { type: 'channel', native: { type: 'qemu' } } };

        await inst.setMachines();

        const calls = inst._calls['setStateChangedAsync'] || [];
        assert.ok(calls.some(c => c[0].includes('qemu_myvm.status')));
    });

    it('setzt available=true für laufende VM', async () => {
        const inst = makeProxmoxInstance();
        inst.proxmox = makeProxmoxMock({
            getClusterResources: async () => [
                { type: 'qemu', name: 'myvm', node: 'pve', vmid: 100, status: 'running' },
            ],
            getResourceStatus: async () => ({
                name: 'myvm', status: 'running', cpu: 0, mem: 0, maxmem: 1,
                disk: 0, maxdisk: 1, uptime: 0, pid: 1, vmid: 100, type: 'qemu',
            }),
        });
        inst.objects = { 'proxmox.0.qemu_myvm': {} };

        await inst.setMachines();

        const calls = inst._calls['setStateChangedAsync'] || [];
        assert.ok(calls.some(c => c[0].includes('qemu_myvm.available') && c[1]?.val === true));
    });

    it('setzt available=false für gestoppte VM', async () => {
        const inst = makeProxmoxInstance();
        inst.proxmox = makeProxmoxMock({
            getClusterResources: async () => [
                { type: 'qemu', name: 'myvm', node: 'pve', vmid: 100, status: 'stopped' },
            ],
        });
        inst.objects = { 'proxmox.0.qemu_myvm': {} };

        await inst.setMachines();

        const calls = inst._calls['setStateChangedAsync'] || [];
        assert.ok(calls.some(c => c[0].includes('qemu_myvm.available') && c[1]?.val === false));
    });

    it('überspringt VMs mit name=undefined (offline Node)', async () => {
        const inst = makeProxmoxInstance();
        inst.proxmox = makeProxmoxMock({
            getClusterResources: async () => [
                { type: 'qemu', name: undefined, node: 'pve', vmid: 100, status: 'stopped' },
            ],
        });
        inst.objects = {};

        await inst.setMachines(); // soll nicht crashen

        const calls = inst._calls['setStateChangedAsync'] || [];
        // Kein State mit 'qemu_undefined' setzen
        assert.ok(!calls.some(c => c[0].includes('qemu_undefined')));
    });

    it('wandelt status unknown in offline um', async () => {
        const inst = makeProxmoxInstance();
        inst.proxmox = makeProxmoxMock({
            getClusterResources: async () => [
                { type: 'qemu', name: 'myvm', node: 'pve', vmid: 100, status: 'unknown' },
            ],
        });
        inst.objects = { 'proxmox.0.qemu_myvm': {} };

        await inst.setMachines();

        const calls = inst._calls['setStateChangedAsync'] || [];
        assert.ok(calls.some(c => c[0].includes('qemu_myvm.status') && c[1].val === 'offline'));
    });

    it('startet Neustart bei neuer VM', async () => {
        const inst = makeProxmoxInstance();
        inst.proxmox = makeProxmoxMock({
            getClusterResources: async () => [
                { type: 'qemu', name: 'newvm', node: 'pve', vmid: 200, status: 'running' },
            ],
        });
        inst.objects = {}; // newvm unbekannt

        await inst.setMachines();

        assert.ok((inst._calls['restart'] || []).length > 0);
    });
});

// ─── Alle Tests – Abschluss-Statuscheck ───────────────────────────────────────

describe('Integrations-Smoke-Test', () => {
    it('onUnload nach onMessage wirft keinen Fehler', async () => {
        const inst = makeProxmoxInstance();
        inst.proxmox = makeProxmoxMock({ getClusterResources: async () => [] });
        inst.getForeignObjectsAsync = async () => ({});
        inst.objects = {};
        inst.proxmoxInstances = [];
        inst.sendTo = () => {};

        await inst.onMessage({ command: 'cleanup', from: 'admin.0', callback: true });

        let ok = false;
        await new Promise(resolve => inst.onUnload(() => { ok = true; resolve(); }));
        assert.equal(ok, true);
    });
});

// ─── getNodes: veraltete Objekte ──────────────────────────────────────────────

describe('getNodes() – veraltete Objekte', () => {
    const channel = { type: 'channel', common: { name: 'x' }, native: {} };

    /** Eine Proxmox-Instanz mit einem Node und einer VM */
    function host(node, vmName, overrides = {}) {
        return makeProxmoxMock({
            nodeURL: `https://${node}:8006/api2/json`,
            getNodes: async () => [{ node, type: 'node', status: 'offline' }],
            getClusterResources: async () => [{ type: 'qemu', name: vmName, node, vmid: 100, status: 'stopped' }],
            ...overrides,
        });
    }

    function makeInstance(instances, objectIds) {
        const inst = makeProxmoxInstance();
        inst.proxmoxInstances = instances;
        inst.proxmox = instances[0];
        inst.objects = Object.fromEntries(objectIds.map(id => [`proxmox.0.${id}`, channel]));
        return inst;
    }

    const deletedIds = inst => (inst._calls['delForeignObjectAsync'] || []).map(c => c[0].replace('proxmox.0.', ''));

    const hostAId = ['node_a', 'qemu_vm-a'];
    const hostBId = ['node_b', 'qemu_vm-b'];

    it('Einzel-Hosts löschen nicht gegenseitig ihre Objekte (#697)', async () => {
        const inst = makeInstance([host('a', 'vm-a'), host('b', 'vm-b')], [...hostAId, ...hostBId]);

        await inst.getNodes();

        assert.deepEqual(deletedIds(inst), []);
    });

    it('nach dem Start erkennt setNodes/setMachines keine "neuen" Objekte, also kein Neustart (#697)', async () => {
        const a = host('a', 'vm-a');
        const b = host('b', 'vm-b');
        const inst = makeInstance([a, b], [...hostAId, ...hostBId]);

        await inst.getNodes();
        for (const mock of [a, b]) {
            inst.proxmox = mock;
            await inst.setNodes(await mock.getNodes());
            await inst.setMachines();
        }

        assert.equal((inst._calls['restart'] || []).length, 0);
    });

    it('löscht Objekte, die keine Instanz mehr kennt, auch rekursiv und aus dem RAM', async () => {
        const inst = makeInstance(
            [host('a', 'vm-a'), host('b', 'vm-b')],
            [...hostAId, ...hostBId, 'node_old', 'qemu_old', 'lxc_old', 'storage_old', 'qemu.old2'],
        );

        await inst.getNodes();

        assert.deepEqual(deletedIds(inst), ['node_old', 'qemu_old', 'lxc_old', 'storage_old', 'qemu.old2']);
        assert.deepEqual(inst._calls['delForeignObjectAsync'][0][1], { recursive: true });
        assert.equal(inst.objects['proxmox.0.node_old'], undefined);
        assert.ok(inst.objects['proxmox.0.node_a']);
    });

    it('fasst Channels anderer Bereiche nicht an', async () => {
        const inst = makeInstance([host('a', 'vm-a')], [...hostAId, 'ceph', 'ha', 'info']);

        await inst.getNodes();

        assert.deepEqual(deletedIds(inst), []);
    });

    it('löscht nichts, wenn eine Instanz keine Nodes liefert', async () => {
        const offline = host('b', 'vm-b', { getNodes: async () => { throw new Error('ECONNREFUSED'); } });
        const inst = makeInstance([host('a', 'vm-a'), offline], [...hostAId, ...hostBId, 'node_old']);

        await inst.getNodes();

        assert.deepEqual(deletedIds(inst), []);
        assert.ok(inst._logs.error.some(m => m.includes('Could not create nodes')));
    });

    it('löscht nichts, wenn eine Instanz keine Ressourcen liefert', async () => {
        const broken = host('b', 'vm-b', { getClusterResources: async () => { throw new Error('HTTP 500'); } });
        const inst = makeInstance([broken, host('a', 'vm-a')], [...hostAId, ...hostBId, 'node_old']);

        await inst.getNodes();

        assert.deepEqual(deletedIds(inst), []);
    });

    it('löscht nichts, wenn der Adapter während des Starts stoppt', async () => {
        const stopped = host('b', 'vm-b', { getNodes: async () => { throw new Error('STOPPED'); } });
        const inst = makeInstance([host('a', 'vm-a'), stopped], [...hostAId, ...hostBId, 'node_old']);

        await inst.getNodes();

        assert.deepEqual(deletedIds(inst), []);
        assert.equal(inst._logs.error.length, 0);
    });

    it('ein Fehler beim Löschen bricht den Start nicht ab und löscht die übrigen', async () => {
        const inst = makeInstance([host('a', 'vm-a')], [...hostAId, 'node_old1', 'node_old2']);
        const deleted = [];
        inst.delForeignObjectAsync = async id => {
            if (id === 'proxmox.0.node_old1') {
                throw new Error('DB error');
            }
            deleted.push(id);
        };

        await inst.getNodes();

        assert.deepEqual(deleted, ['proxmox.0.node_old2']);
        assert.ok(inst._logs.warn.some(m => m.includes('node_old1')));
    });
});

// ─── States gelöschter Objekte (#774) ─────────────────────────────────────────

describe('States gelöschter Objekte (#774)', () => {
    /** Legt einen Channel mit States an, wie er nach einem früheren Start in der Datenbank steht */
    function addChannel(inst, id, type, stateNames) {
        const fullId = `proxmox.0.${id}`;
        inst._objects[fullId] = { type: 'channel', common: { name: id }, native: { type } };
        for (const name of stateNames) {
            inst._objects[`${fullId}.${name}`] = { type: 'state', common: { name }, native: {} };
            inst._states[`${fullId}.${name}`] = { val: 1, ack: true };
        }
    }

    const idsBelow = (map, id) => Object.keys(map).filter(k => k === `proxmox.0.${id}` || k.startsWith(`proxmox.0.${id}.`));

    const pve = (overrides = {}) =>
        makeProxmoxMock({
            getNodes: async () => [{ node: 'pve', type: 'node', status: 'offline' }],
            getClusterResources: async () => [
                { type: 'qemu', id: 'qemu/100', name: 'web', node: 'pve', vmid: 100, status: 'stopped' },
                { type: 'storage', id: 'storage/pve/pbs', storage: 'pbs', node: 'pve', shared: 1, status: 'available' },
            ],
            ...overrides,
        });

    async function start(instances) {
        const inst = makeProxmoxInstance({ requestStorageInformation: false });
        inst.proxmoxInstances = instances;
        inst.proxmox = instances[0];
        addChannel(inst, 'storage_pbs', 'storage', ['active', 'used']);
        await inst.readObjects();
        await inst.getNodes();
        return inst;
    }

    it('Storage-Abfrage aus: Channel, Objekte und States werden entfernt', async () => {
        const inst = await start([pve()]);

        assert.deepEqual(idsBelow(inst._objects, 'storage_pbs'), []);
        assert.deepEqual(idsBelow(inst._states, 'storage_pbs'), []);
        assert.equal(inst.objects['proxmox.0.storage_pbs'], undefined);
        assert.ok(inst._states['proxmox.0.node_pve.status'], 'die anderen States bleiben');
        assert.ok(inst._states['proxmox.0.qemu_web.status'], 'die anderen States bleiben');
    });

    it('antwortet eine Instanz nicht, bleiben die Storage-Objekte und ihre States', async () => {
        const offline = pve({ getNodes: async () => { throw new Error('ECONNREFUSED'); } });
        const inst = await start([pve(), offline]);

        assert.equal(idsBelow(inst._objects, 'storage_pbs').length, 3);
        assert.equal(idsBelow(inst._states, 'storage_pbs').length, 2);
        assert.equal((inst._calls['delForeignStateAsync'] || []).length, 0);
    });

    it('der Cleanup-Button löscht auch die States der verwaisten Maschinen', async () => {
        const inst = makeProxmoxInstance();
        useProxmoxMock(inst, pve());
        addChannel(inst, 'qemu_web', 'qemu', ['status']);
        addChannel(inst, 'qemu_old', 'qemu', ['status', 'cpu']);
        await inst.readObjects();

        await inst.onMessage({ command: 'cleanup', from: 'admin.0', callback: true });

        assert.deepEqual(idsBelow(inst._objects, 'qemu_old'), []);
        assert.deepEqual(idsBelow(inst._states, 'qemu_old'), []);
        assert.ok(inst._states['proxmox.0.qemu_web.status']);
    });
});

// ─── onReady: erste Abfrage (#678) ────────────────────────────────────────────

describe('onReady() – erste Abfrage (#678)', () => {
    it('startet die erste Abfrage kurz nach dem Start, nicht erst nach dem Intervall', async () => {
        const { ProxmoxUtils } = require('../build/lib/proxmox');
        const originalTicket = ProxmoxUtils.prototype.ticket;
        ProxmoxUtils.prototype.ticket = async () => {};

        try {
            const inst = makeProxmoxInstance();
            inst.config.requestInterval = 600;
            inst.initConfig = async () => {
                inst.individualNodesList = [{ realmIp: '10.0.0.1', realmPort: 8006, realmUser: 'root', realmPassword: 'x', realm: 'pam' }];
                return true;
            };
            inst.readObjects = async () => {};
            inst.getNodes = async () => {};
            const delays = [];
            inst.sendRequest = delay => delays.push(delay);

            await inst.onReady();

            assert.deepEqual(delays, [1000]);
        } finally {
            ProxmoxUtils.prototype.ticket = originalTicket;
        }
    });
});

// ─── Gleich benannte Hosts ────────────────────────────────────────────────────

describe('Einzel-Hosts mit gleichen Namen', () => {
    /** Ein Einzel-Host namens "pve" mit einer VM "web" (VMID 100) und einem lokalen Storage */
    function pve(hostId, overrides = {}) {
        return makeProxmoxMock({
            hostId,
            nodeURL: `https://${hostId}:8006/api2/json`,
            getNodes: async () => [{ node: 'pve', type: 'node', status: 'offline' }],
            getClusterResources: async () => [
                { type: 'qemu', id: 'qemu/100', name: 'web', node: 'pve', vmid: 100, status: 'stopped' },
                { type: 'storage', id: 'storage/pve/local', storage: 'local', node: 'pve', status: 'unknown' },
            ],
            ...overrides,
        });
    }

    function makeInstance(instances, objectIds = [], config = {}) {
        const inst = makeProxmoxInstance({ requestStorageInformation: true, ...config });
        inst.proxmoxInstances = instances;
        inst.proxmox = instances[0];
        inst.objects = Object.fromEntries(
            objectIds.map(id => [`proxmox.0.${id}`, { type: 'channel', common: { name: 'x' }, native: {} }]),
        );
        return inst;
    }

    const hostAIds = ['node_pve_a', 'qemu_web_a', 'storage_pve_local_a'];
    const hostBIds = ['node_pve_b', 'qemu_web_b', 'storage_pve_local_b'];
    const deletedIds = inst => (inst._calls['delForeignObjectAsync'] || []).map(c => c[0].replace('proxmox.0.', ''));

    it('jeder Host bekommt eigene Node-, VM- und Storage-Objekte', async () => {
        const inst = makeInstance([pve('a'), pve('b')]);

        await inst.getNodes();

        for (const id of [...hostAIds, ...hostBIds]) {
            assert.ok(inst.objects[`proxmox.0.${id}`], `${id} fehlt`);
        }
        assert.equal(inst.objects['proxmox.0.node_pve'], undefined);
        assert.equal(inst.objects['proxmox.0.qemu_web'], undefined);
    });

    it('funktioniert auch mit newTreeStructure', async () => {
        const inst = makeInstance([pve('a'), pve('b')], [], { newTreeStructure: true });

        await inst.getNodes();

        assert.ok(inst.objects['proxmox.0.qemu.web_a']);
        assert.ok(inst.objects['proxmox.0.qemu.web_b']);
        assert.ok(inst.objects['proxmox.0.storage.pve_local_b']);
    });

    it('die bisher gemeinsamen Objekte werden gelöscht', async () => {
        const inst = makeInstance([pve('a'), pve('b')], ['node_pve', 'qemu_web', 'storage_pve_local']);

        await inst.getNodes();

        assert.deepEqual(deletedIds(inst), ['node_pve', 'qemu_web', 'storage_pve_local']);
    });

    it('keine Neustarts im Betrieb', async () => {
        const a = pve('a');
        const b = pve('b');
        const inst = makeInstance([a, b]);

        await inst.getNodes();
        for (const mock of [a, b]) {
            inst.proxmox = mock;
            await inst.setNodes(await mock.getNodes());
            await inst.setMachines();
        }

        assert.equal((inst._calls['restart'] || []).length, 0);
    });

    it('Buttons merken sich ihren Host', async () => {
        const inst = makeInstance([pve('a'), pve('b')]);

        await inst.getNodes();

        assert.equal(inst._objects['proxmox.0.node_pve_b.reboot'].native.host, 'b');
        assert.equal(inst._objects['proxmox.0.qemu_web_b.stop'].native.host, 'b');
    });

    for (const [button, native, method] of [
        ['node_pve_a.reboot', { type: 'node', node: 'pve', host: 'a' }, 'nodeReboot'],
        ['qemu_web_a.stop', { type: 'qemu', node: 'pve', vmid: 100, host: 'a' }, 'qemuStop'],
    ]) {
        it(`${method} geht an den Host des Buttons, nicht an den zuletzt gelisteten`, async () => {
            const called = [];
            const a = pve('a', { [method]: async () => { called.push('a'); return {}; } });
            const b = pve('b', { [method]: async () => { called.push('b'); return {}; } });
            const inst = makeInstance([a, b]);
            inst.nodeInstanceMap = { pve: b };
            inst.sendRequest = () => {};
            inst.getForeignObjectAsync = async () => ({ native });

            await inst.onStateChange(`proxmox.0.${button}`, { val: true, ack: false });

            assert.deepEqual(called, ['a']);
        });
    }

    it('Buttons älterer Versionen ohne host gehen weiter über den Node-Namen', async () => {
        const called = [];
        const b = pve('b', { nodeReboot: async () => { called.push('b'); return {}; } });
        const inst = makeInstance([pve('a'), b]);
        inst.nodeInstanceMap = { pve: b };
        inst.sendRequest = () => {};
        inst.getForeignObjectAsync = async () => ({ native: { type: 'node', node: 'pve' } });

        await inst.onStateChange('proxmox.0.node_pve.reboot', { val: true, ack: false });

        assert.deepEqual(called, ['b']);
    });

    it('verschiedene Namen behalten ihre IDs, auch mit mehreren Hosts', async () => {
        const other = pve('b', {
            getNodes: async () => [{ node: 'pve2', type: 'node', status: 'offline' }],
            getClusterResources: async () => [{ type: 'qemu', name: 'db', node: 'pve2', vmid: 100, status: 'stopped' }],
        });
        const inst = makeInstance([pve('a'), other]);

        await inst.getNodes();

        assert.ok(inst.objects['proxmox.0.node_pve']);
        assert.ok(inst.objects['proxmox.0.node_pve2']);
        assert.ok(inst.objects['proxmox.0.qemu_web']);
        assert.ok(inst.objects['proxmox.0.qemu_db']);
    });

    it('nur die betroffene ID bekommt den Zusatz', async () => {
        const other = pve('b', {
            getNodes: async () => [{ node: 'pve2', type: 'node', status: 'offline' }],
            getClusterResources: async () => [{ type: 'qemu', name: 'web', node: 'pve2', vmid: 200, status: 'stopped' }],
        });
        const inst = makeInstance([pve('a'), other]);

        await inst.getNodes();

        assert.ok(inst.objects['proxmox.0.node_pve']);
        assert.ok(inst.objects['proxmox.0.node_pve2']);
        assert.ok(inst.objects['proxmox.0.qemu_web_a']);
        assert.ok(inst.objects['proxmox.0.qemu_web_b']);
    });

    it('gleiche Namen auf einem Host und auf dem anderen: VMID und Host', async () => {
        const twins = pve('a', {
            getClusterResources: async () => [
                { type: 'qemu', name: 'web', node: 'pve', vmid: 100, status: 'stopped' },
                { type: 'qemu', name: 'web', node: 'pve', vmid: 101, status: 'stopped' },
                { type: 'qemu', name: 'web_100', node: 'pve', vmid: 7, status: 'stopped' },
            ],
        });
        const inst = makeInstance([twins, pve('b')]);

        await inst.getNodes();

        assert.ok(inst.objects['proxmox.0.qemu_web_100']);
        assert.ok(inst.objects['proxmox.0.qemu_web_101']);
        assert.ok(inst.objects['proxmox.0.qemu_web_100_7']);
        assert.equal(inst._objects['proxmox.0.qemu_web_100.stop'].native.vmid, 100);
    });

    it('die IDs bleiben, wenn der andere Host beim Start nicht antwortet', async () => {
        const offline = pve('b', { getNodes: async () => { throw new Error('ECONNREFUSED'); } });
        const a = pve('a');
        const inst = makeInstance([a, offline], [...hostAIds, ...hostBIds]);

        await inst.getNodes();

        assert.deepEqual(deletedIds(inst), []);
        assert.equal(inst.objects['proxmox.0.node_pve'], undefined);

        inst.proxmox = a;
        await inst.setNodes(await a.getNodes());
        await inst.setMachines();
        assert.equal((inst._calls['restart'] || []).length, 0);
    });

    it('die IDs bleiben, wenn der andere Host aus der Konfiguration entfernt wird', async () => {
        const inst = makeInstance([pve('a')], [...hostAIds, ...hostBIds]);

        await inst.getNodes();

        assert.deepEqual(deletedIds(inst), hostBIds);
        assert.ok(inst.objects['proxmox.0.node_pve_a']);
    });

    it('antwortet der zweite Host erst im Betrieb, startet der Adapter neu', async () => {
        let online = false;
        const a = pve('a', { getNodes: async () => [{ node: 'pve', type: 'node', status: 'online' }] });
        const b = pve('b', {
            getNodes: async () => {
                if (!online) throw new Error('ECONNREFUSED');
                return [{ node: 'pve', type: 'node', status: 'offline' }];
            },
        });
        const inst = makeInstance([a, b]);

        await inst.getNodes();
        assert.ok(inst.objects['proxmox.0.node_pve']);

        online = true;
        await inst.registerInstanceIds(b, await b.getNodes());
        inst.proxmox = a;
        await inst.setNodes(await a.getNodes());

        assert.equal((inst._calls['restart'] || []).length, 1);
    });

    it('der Cleanup-Button behält die IDs mit Host-Zusatz', async () => {
        const a = pve('a');
        const b = pve('b');
        const inst = makeInstance([a, b]);
        await inst.getNodes();

        const channels = {
            'proxmox.0.qemu_web_a': { type: 'channel', native: { type: 'qemu' } },
            'proxmox.0.qemu_web_b': { type: 'channel', native: { type: 'qemu' } },
        };
        inst.getForeignObjectsAsync = async () => channels;
        let deleted = 0;
        inst.delForeignObjectAsync = async () => { deleted++; };
        inst.restart = () => {};
        let response = null;
        inst.sendTo = (from, cmd, data) => { response = data; };

        await inst.onMessage({ command: 'cleanup', from: 'admin.0', callback: true });

        assert.equal(response?.result, 'ok');
        assert.equal(deleted, 0);
    });

    it('mit nur einer Instanz keine zusätzliche Abfrage', async () => {
        let calls = 0;
        const single = pve('a', {
            getClusterResources: async () => {
                calls++;
                return [];
            },
        });
        const inst = makeInstance([single]);

        await inst.getNodes();

        assert.equal(calls, 1);
        assert.equal(inst.instanceIds.size, 0);
        assert.ok(inst.objects['proxmox.0.node_pve']);
    });
});

// ─── Verfügbare Updates der Nodes ─────────────────────────────────────────────

describe('Verfügbare Updates der Nodes', () => {
    const NODES = [{ node: 'pve', type: 'node', status: 'online', cpu: 0.1, maxcpu: 4 }];

    function setup(config = {}) {
        const inst = makeProxmoxInstance({ requestUpdateInformation: true, updateCheckInterval: 60, ...config });
        let reads = 0;
        const mock = useProxmoxMock(inst, makeProxmoxMock({
            getNodes: async () => NODES,
            getNodeUpdates: async () => {
                reads++;
                return [{ Package: 'pve-manager', OldVersion: '9.0.1', Version: '9.0.2', Origin: 'Proxmox' }];
            },
        }));
        inst.objects['proxmox.0.node_pve'] = { type: 'channel', common: { name: 'pve' }, native: { type: 'node' } };
        return { inst, mock, reads: () => reads };
    }

    /** Führt die nächste geplante Abfrage aus */
    async function poll(inst) {
        await inst._timers.filter(t => !t.cancelled).at(-1).fn();
    }

    it('liest die Updates in der ersten Abfrage und danach erst wieder nach dem Intervall', async () => {
        const { inst, mock, reads } = setup();

        inst.sendRequest(1);
        await poll(inst);
        assert.equal(reads(), 1);
        assert.equal(inst._states['proxmox.0.node_pve.updates.count'].val, 1);

        await poll(inst);
        assert.equal(reads(), 1, 'innerhalb des Intervalls nicht erneut');

        inst.lastUpdateCheck.set(mock, Date.now() - 61 * 60000);
        await poll(inst);
        assert.equal(reads(), 2, 'nach dem Intervall erneut');
    });

    describe('Kernel-Update-Zeitplan', () => {
        it('prüft sofort und plant die nächste Prüfung nach 60 Minuten unabhängig vom Polling', async () => {
            const inst = makeProxmoxInstance({ checkKernelUpdates: true, requestUpdateInformation: false });
            let reads = 0;
            useProxmoxMock(inst, makeProxmoxMock({
                getNodes: async () => [{ node: 'pve', type: 'node', status: 'online' }],
                getNodeUpdates: async () => {
                    reads++;
                    return [{ Package: 'proxmox-kernel-6.8', Version: '6.8.12-10' }];
                },
            }));
            inst.scheduleKernelUpdateCheck(0);
            const first = inst._timers.find(t => t.delay === 0);
            await first.fn();
            assert.equal(reads, 1);
            assert.equal(inst._states['info.newUpdate'].val, '6.8.12-10');
            const hourly = inst._timers.find(t => t.delay >= 3599000 && t.delay <= 3600000);
            assert.ok(hourly);
            inst.sendRequest(1);
            assert.equal(hourly.cancelled, false);
            await hourly.fn();
            assert.equal(reads, 2);
        });

        it('entfernt den geplanten Timer beim Stoppen', async () => {
            const inst = makeProxmoxInstance({ checkKernelUpdates: true });
            inst.scheduleKernelUpdateCheck(3600000);
            const timer = inst._timers[0];
            await new Promise(resolve => inst.onUnload(resolve));
            assert.equal(timer.cancelled, true);
        });

        it('startet die Prüfung nur bei aktivierter Option', async () => {
            const { ProxmoxUtils } = require('../build/lib/proxmox');
            const originalTicket = ProxmoxUtils.prototype.ticket;
            ProxmoxUtils.prototype.ticket = async () => {};
            try {
                for (const enabled of [false, true]) {
                    const inst = makeProxmoxInstance({ checkKernelUpdates: enabled });
                    inst.initConfig = async () => {
                        inst.individualNodesList = [{ realmIp: '10.0.0.1', realmPort: 8006, realmUser: 'root', realmPassword: 'x', realm: 'pam' }];
                        return true;
                    };
                    inst.readObjects = async () => {};
                    inst.getNodes = async () => {};
                    const delays = [];
                    inst.scheduleKernelUpdateCheck = delay => delays.push(delay);
                    await inst.onReady();
                    assert.deepEqual(delays, enabled ? [0] : []);
                    if (!enabled) assert.equal(inst._states['info.newUpdate'].val, '');
                }
            } finally {
                ProxmoxUtils.prototype.ticket = originalTicket;
            }
        });
    });

    it('liest ohne die Option keine Updates', async () => {
        const { inst, reads } = setup({ requestUpdateInformation: false });

        inst.sendRequest(1);
        await poll(inst);

        assert.equal(reads(), 0);
    });

    it('Button updates.refresh aktualisiert die Paketliste des Nodes und liest die Updates neu', async () => {
        const { inst, mock, reads } = setup();
        let refreshed = '';
        // Ohne UPID wartet der Button nicht auf die Aufgabe
        mock.refreshNodeUpdates = async node => {
            refreshed = node;
            return { data: undefined };
        };
        inst.getForeignObjectAsync = async () => ({ native: { type: 'node', node: 'pve' } });

        await inst.onStateChange('proxmox.0.node_pve.updates.refresh', { val: true, ack: false });

        assert.equal(refreshed, 'pve');
        assert.equal(reads(), 1);
        assert.equal(inst._states['proxmox.0.node_pve.updates.count'].val, 1);
        // Das Widget wartet auf die Bestätigung
        const acks = (inst._calls['setStateAsync'] || []).filter(c => c[0] === 'proxmox.0.node_pve.updates.refresh');
        assert.deepEqual(acks.map(c => c[1]), [{ val: true, ack: true }]);
    });

    it('setzt ein Intervall unter 10 Minuten auf 10 Minuten', async () => {
        const inst = makeProxmoxInstance({ requestUpdateInformation: true, updateCheckInterval: 1 });
        await inst.initConfig();
        assert.equal(inst.config.updateCheckInterval, 10);
    });
});
