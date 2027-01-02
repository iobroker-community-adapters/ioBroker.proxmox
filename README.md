![Logo](admin/proxmox.png)

# ioBroker.proxmox

[![NPM version](https://img.shields.io/npm/v/iobroker.proxmox?style=flat-square)](https://www.npmjs.com/package/iobroker.proxmox)
[![Downloads](https://img.shields.io/npm/dm/iobroker.proxmox?label=npm%20downloads&style=flat-square)](https://www.npmjs.com/package/iobroker.proxmox)
![node-lts](https://img.shields.io/node/v-lts/iobroker.proxmox?style=flat-square)
![Libraries.io dependency status for latest release](https://img.shields.io/librariesio/release/npm/iobroker.proxmox?label=npm%20dependencies&style=flat-square)

![GitHub](https://img.shields.io/github/license/iobroker-community-adapters/iobroker.proxmox?style=flat-square)
![GitHub repo size](https://img.shields.io/github/repo-size/iobroker-community-adapters/iobroker.proxmox?logo=github&style=flat-square)
![GitHub commit activity](https://img.shields.io/github/commit-activity/m/iobroker-community-adapters/iobroker.proxmox?logo=github&style=flat-square)
![GitHub last commit](https://img.shields.io/github/last-commit/iobroker-community-adapters/iobroker.proxmox?logo=github&style=flat-square)
![GitHub issues](https://img.shields.io/github/issues/iobroker-community-adapters/iobroker.proxmox?logo=github&style=flat-square)
![GitHub Workflow Status](https://img.shields.io/github/actions/workflow/status/iobroker-community-adapters/iobroker.proxmox/test-and-release.yml?branch=master&logo=github&style=flat-square)

## Versions

![Beta](https://img.shields.io/npm/v/iobroker.proxmox.svg?color=red&label=beta)
![Stable](http://iobroker.live/badges/proxmox-stable.svg)
![Installed](http://iobroker.live/badges/proxmox-installed.svg)

Control and use data from your Proxmox VE

## Documentation

[🇺🇸 Documentation](./docs/en/README.md)

[🇩🇪 Dokumentation](./docs/de/README.md)

## Changelog
<!--
	Placeholder for the next version (at the beginning of the line):
	### **WORK IN PROGRESS**
-->
### **WORK IN PROGRESS**
- (@Apollon77) Revised all texts and the translations
- (copilot) Adapter requires node.js >= 22.22.2 now
- (Brainbug01) Fixed missing parent objects: `loadavg`, `memory` and `swap` of the nodes and, with the new tree structure, `qemu`, `lxc` and `storage` are created as folders now
- (GermanBluefox) Objects of disks are removed when the disk information is switched off, and the states of removed objects are deleted too (#774)

### 3.1.0 (2026-12-23)
- (bluefox) Added the option "Request available updates" (off by default): the available package updates of the nodes in `node_<name>.updates`, with a button to refresh the package index. The Proxmox user needs the permission `Sys.Audit`, for the button also `Sys.Modify`
- (bluefox) The device manager shows the number of available updates in the details of a node
- (copilot) Added the option "Check for new kernel versions" (off by default): writes the available kernel updates of the nodes to `info.newUpdate`, at the start and every hour
- (bluefox) Added the vis-2 widget "Proxmox node" with the available updates and a button to refresh them
- (bluefox) Added the widgets "Proxmox VM or container" and "Proxmox node" for the devices adapter and as web components for Aura and other UIs
- (GermanBluefox) Added an optional reboot button to the vis-2 widget for VMs and containers (#729)
- (GermanBluefox) Added the state `info.unreachable` with the role `indicator.maintenance.unreach` (inverted `info.connection`) for the type detector (#728)
- (Brainbug01) Filled the `smart` state of SATA disks with a tab-separated table of their SMART attributes (ID, name, value, worst, threshold, fail, raw). Before, only NVMe and SAS disks got this state
- (bluefox) Added a notice about the changed object IDs for users updating from 2.x (#717)
- (bluefox) Added `declareUsedResources: false`, so js-controller 8 no longer registers the Proxmox API port as a port used by the adapter (#730)

### 3.0.0 (2026-11-08)
- (copilot) Adapter requires node.js >= 22.19.0 now
- (bluefox) The adapter was refactored to TypeScript. It can only be installed from npm now, not from GitHub
- (bluefox) Fixed the cleanup button in the configuration dialog, it never got an answer from the adapter
- (bluefox) Repaired the translations of the configuration dialog, which were broken since 2.5.0
- (bluefox) VMs and containers with the same name no longer share their states and buttons: all of them get the object ID `<name>_<vmid>`. Other object IDs do not change (#702)
- (bluefox) Buttons no longer execute their command twice when the states are stored in Redis (#703)
- (bluefox) With several individual nodes, the instances no longer delete each other's objects, which caused a restart loop and missing data. If a node does not answer during the start, old objects are kept until the next start (#697, #622, #612)
- (bluefox) The first poll runs right after the start instead of after the configured interval, so the instance turns green sooner (#678)
- (bluefox) Individual hosts with the same node name, or with VMs and storages of the same name, no longer share their objects: all of them get `_<host>` added to the object ID, for example `node_pve_192-168-1-10`. A button now always reaches the host it belongs to. Other object IDs do not change
- (bluefox) Added the device manager: nodes, VMs and containers with status, CPU and RAM, and start, shutdown, reboot and stop with a confirmation
- (bluefox) Added a vis-2 widget that shows the state of a VM or container and can start and stop it. An option hides the controls
- (bluefox) The device manager cards show an icon per type, the status in color, the uptime, the load with warning colors and a details dialog
- (bluefox) The widget selects the machine from a list and shows the uptime and load bars. An own icon or image can be selected
- (bluefox) Added the state `uptime_text` to nodes, VMs and containers, for example `3 d 4 h`

### 2.6.3 (2026-07-31)
* (arteck) fix next node reconnect
* (arteck) add state info.node for actual node ip

### 2.6.2 (2026-07-15)
* (arteck) restructure ceph health message

### 2.6.1 (2026-05-21)
* (arteck) fix reconnect

Older changes can be found in [CHANGELOG_OLD.md](CHANGELOG_OLD.md)

## License

The MIT License (MIT)


Copyright (c) 2023-2027 iobroker-community-adapters <iobroker-community-adapters@gmx.de>  
Copyright (c) 2023 MeisterTR <meistertr.smarthome@gmail.com>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN


THE SOFTWARE.
