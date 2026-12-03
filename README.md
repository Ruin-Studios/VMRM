# VMRM

Pixel-art editor for Minecraft textures, models and particles (Windows, Tauri 2 + React).

## Download

Installers are on the Releases page. VMRM updates itself.

## Repository

| Folder | What |
| --- | --- |
| `vmrm` | The app (Tauri 2 + React). |
| `sdk` | `vmrm-sdk`: types and the `vmrm-plugin` CLI for runtime plugins. |
| `defaultplugin` | Built-in plugin (project types, editors, panels), embedded in the app. |
| `debugplugin` | Developer-only plugin (UI Icons, samples). Not embedded. |
| `ruinblocks` | Example plugin for the Ruin Blocks API. |
| `brushpacks` | Optional brush packs (`.vmbrushpack`) and the scripts that make them. |
| `samples` | Sample models. |

## Build

```
cd vmrm
npm install
npx vmrm-plugin build ../defaultplugin
npx tauri dev
```

## Notes

- NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.
- VMRM does not include any Minecraft assets. Vanilla textures are read at runtime from your own Minecraft installation.

## License

MIT. See `LICENSE`. Third-party licenses: `vmrm/src-tauri/THIRD_PARTY_NOTICES.txt`.
