![Logo](../../admin/proxmox.png)

# ioBroker.proxmox

## Anforderungen
- Node.js 22.19 (oder neuer)
- js-controller 6.0.11 (oder neuer)
- Admin Adapter 7.7.22 (oder neuer)  
  
***  
>Die Dokumentation basiert auf dem Stand der Version 2.4.0  
Alle Bilder sind Beispiele und können je nach Systemkonfiguration abweichen.

## Nodes

![Option](../pictures/optionen.png)  
  
### Anfrage-Intervall  
Standard sind 30 Sekunden. Der kleinste Wert sind 5 Sekunden.  
  
> Mit klicken auf das Plussymbol wird eine neue Zeile für ein Node hinzugefügt. in einer Insatnnz können alle Nodes eingetragen werden.  
  
### IP Adresse 
Die IP Adresse des Proxmox Server bzw. der Servername.
  
### Port  
Standard ist der Port 8006, wenn bei der Installation ein anderer Port eingestell wurde, muss dieser hier auch geändert.  

### Nutzername  
Bei der Installation wird root als Standard eingestellt. Wenn ein neuer User für den Abruf der Daten in Proxmox erstellt wird, kommt hier sein Loginname rein.  
  
### Passwort  
Passwort vom root bzw. vom neu erstellten User.  

### Realm
Auswahl zwischen `Standard Authentifizierung` und dem `Proxmox Authentifizierungsserver`.  
Als Standard sollte hier der selbe Dienst gewählt werden, wie im Login auf der Weboberfläche.  
![proxmox login](../pictures/proxmox_login.png)  
  
***
## Weitere Informationen  
    
### Festplatten Informationen
Bei der Auswahl werden in den Objekten diese Datenpunkte angelegt, diese können sich je nach Festplattentyp unterscheiden.  
![disk info](../pictures/disk_info.png)  
  
### HA informationen  
Es werden alle Nodes des HA-Cluster aufgelistet. Welcher Node Master ist und welcher das Quorum übernimmt.  
![HA Strucktur](../pictures/HA_structure.png)    

### Ceph Informationen  
in Arbeit  

### neue Baumstruktur  
Bei der neuen Baumstruktur werden `LXC Container` und `VM` unter einen Hauptordner gesammelt.  
  
alte Struktur  
![object strcture](../pictures/object_structure.png)  
  
neue Struktur    
![new object structure](../pictures/new_object_structure.png)  
  
### Speicher Informationen / storage information
Hiermit werden die Informationen zu den verwendeten Speichertypen hinterlegt. 
![storage](../pictures/storage.png)  
  
### Backup Informationen
Es wird der Datenpunkt `backupJSON` unter den einzelnen Speicher / Storage angelegt.  
Hier im Beispiel des Backup-Speichers werden in dem JSON die Backups gelistet, welche in Proxmox konfiguriert wurden.  
![backupJSON](../pictures/backupJSON.png)  

zum Beispiel
```json
  "backup_pve:backup/vzdump-lxc-100-2024_12_24-03_00_03.tar.zst": {
    "subtype": "lxc",
    "format": "tar.zst",
    "volid": "backup_pve:backup/vzdump-lxc-100-2024_12_24-03_00_03.tar.zst",
    "ctime": 1735005603,
    "notes": "iobDev, 100",
    "vmid": 100,
    "content": "backup",
    "size": 3486489024
  },
  "backup_pve:backup/vzdump-lxc-100-2024_12_25-03_00_00.tar.zst": {
    "size": 3487399986,
    "notes": "iobDev, 100",
    "content": "backup",
    "vmid": 100,
    "format": "tar.zst",
    "volid": "backup_pve:backup/vzdump-lxc-100-2024_12_25-03_00_00.tar.zst",
    "ctime": 1735092000,
    "subtype": "lxc"
  },
  "backup_pve:backup/vzdump-lxc-100-2024_12_26-03_00_02.tar.zst": {
    "size": 3486595678,
    "content": "backup",
    "vmid": 100,
    "notes": "iobDev, 100",
    "ctime": 1735178402,
    "volid": "backup_pve:backup/vzdump-lxc-100-2024_12_26-03_00_02.tar.zst",
    "format": "tar.zst",
    "subtype": "lxc"
  },
```

### Verfügbare Updates
Mit der Option **Verfügbare Updates abfragen** liest der Adapter die verfügbaren Paket-Updates (apt) jedes Nodes, der online ist.
Das geschieht in der ersten Abfrage nach dem Start und danach im eingestellten Intervall (Standard 60 Minuten, mindestens 10 Minuten).

Die separate Option **Auf neue Kernel-Versionen prüfen** prüft alle Nodes beim Start und danach alle 60 Minuten.
`info.newUpdate` enthält die verfügbare Proxmox-Kernel-Paketversion oder eine leere Zeichenkette, wenn kein Update
verfügbar ist. Bei unterschiedlichen Versionen werden diese durch Kommas getrennt. Ist ein Node offline oder schlägt
eine Anfrage fehl, bleibt der letzte Wert erhalten. Das Abschalten der Option leert den Wert.
Die Prüfung benötigt `Sys.Audit` und liest die vorhandene Paketliste, ohne sie zu aktualisieren oder Updates zu installieren.

| State | Beschreibung |
| --- | --- |
| `node_<name>.updates.count` | Anzahl der verfügbaren Updates |
| `node_<name>.updates.list` | Die Updates als JSON, zum Beispiel `[{"package": "pve-manager", "oldVersion": "9.0.1", "version": "9.0.2", "origin": "Proxmox"}]` |
| `node_<name>.updates.refresh` | Button: aktualisiert die Paketliste des Nodes (wie `apt-get update`) und liest die Updates neu |

Proxmox aktualisiert die Paketliste selbst einmal am Tag. Den Button braucht es nur, wenn neue Updates sofort erscheinen sollen.
Im Device Manager stehen die Updates in den Details eines Nodes.

Benötigte Rechte des Proxmox-Benutzers auf `/nodes/<name>`: `Sys.Audit` zum Lesen, `Sys.Modify` für den Button.

Erkannt werden nur die Updates des Proxmox-Hosts. Was in einem Container oder einer VM installiert ist, liefert die Proxmox-API nicht.

## vis-2-Widget

Der Widget-Satz „Proxmox“ enthält ein Widget für eine VM oder einen Container. Wähle die Maschine aus der Liste aus. Das Widget zeigt Zustand, Laufzeit, CPU und RAM und hat Tasten zum Starten und Stoppen.

- **Laufzeit anzeigen:** Die Laufzeit erscheint, solange die Maschine läuft.
- **Symbol anzeigen:** Die Farbe des Symbols zeigt den Zustand. Unter **Icon** kannst du ein eigenes Icon wählen, unter **Bild** eine eigene Bilddatei. Ein Bild hat Vorrang vor dem Icon und behält seine eigenen Farben.
- **Steuerung anzeigen:** Ohne diese Option zeigt das Widget nur den Zustand an. Das ist sinnvoll, wenn ein vis-Projekt für Personen erreichbar ist, die keine Maschinen stoppen sollen. Die Rückfrage ist kein Zugriffsschutz.
- **Stopp-Taste:** Standardmäßig fährt sie die Maschine sauber herunter. „Sofort ausschalten“ nutzt den Proxmox-Befehl `stop`, dabei können nicht gespeicherte Daten verloren gehen.
- Nach einem Befehl aktualisiert sich der Zustand mit der nächsten Abfrage, also nach etwa 10 Sekunden. Bis dahin zeigt das Widget „Wird ausgeführt“.

### Widget „Proxmox-Node“

Das zweite Widget des Satzes zeigt einen Proxmox-Node: Zustand, Laufzeit, CPU und RAM und die verfügbaren Updates. Wähle den Node aus der Liste aus.

- **Verfügbare Updates:** „Anzeigen und aktualisieren“ zeigt die Anzahl der Updates und eine Taste, die die Paketliste des Nodes aktualisiert (wie `apt update`). „Nur anzeigen“ zeigt nur die Anzahl, „Nicht anzeigen“ blendet beides aus. Die Pakete stehen im Tooltip der Anzeige.
- Die Anzeige braucht im Adapter die Option **Verfügbare Updates abfragen**, die Taste dazu das Recht `Sys.Modify` des Proxmox-Benutzers.
- Während die Paketliste aktualisiert wird, zeigt die Taste „Wird aktualisiert“. Das kann bis zu zwei Minuten dauern.
- Installiert werden die Updates weiter in der Proxmox-Oberfläche, über die API ist das nicht möglich.
- Laufzeit, Symbol, Icon, Bild und „Ohne Karte“ funktionieren wie beim Widget für VMs und Container.

## Widgets für devices und Web-Komponenten

Die beiden Widgets gibt es auch für den Adapter devices und als Web-Komponenten:

- **devices:** „Proxmox-VM oder -Container“ und „Proxmox-Node“ im Satz „Proxmox“. Die Größe 1x1 ist eine Kachel mit dem Zustand und einer Taste, 2x0.5 eine Zeile, 2x1 eine Karte mit CPU und RAM.
- **Web-Komponenten:** `<iob-proxmox-machine>` und `<iob-proxmox-node>` für Aura und jede andere Oberfläche, die Web-Komponenten anzeigt. Sie passen sich der Größe ihres Rahmens an: Ein kleiner zeigt eine Kachel, ein breiter eine Karte mit CPU und RAM. devices bietet statt ihrer die eigenen Widgets an.

In devices wählst du zuerst die Instanz und dann die VM, den Container oder den Node aus der Liste. Die Liste liefert die Instanz, sie muss dafür laufen. Bei den Web-Komponenten wählst du im Objektbaum den Kanal aus, zum Beispiel `proxmox.0.lxc_web` oder `proxmox.0.node_pve`. Die übrigen Einstellungen sind dieselben wie bei den vis-2-Widgets. In devices kann ein Widget, das die Zugriffsrechte nur zum Lesen freigeben, keine Befehle senden. Die Rückfrage vor dem Stoppen ist kein Zugriffsschutz.

Erscheinen die neuen Widgets nach einem Update des Adapters nicht, hilft `iobroker upload proxmox`.
