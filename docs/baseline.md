# Исходная версия для сравнения

Протокол этапа 0 от 14 декабря 2026 года. Статус задач хранится в [плане](../ROADMAP.md#baseline).

| Компонент | Проверенная версия |
| --- | --- |
| Nexora Assist 1.0.0, Rust | `a4757e4907ea640954915b9ae4a70889657355f9` |
| Nexora Assist Desktop, исходный демочат | `10edf56e328c10a7c5a28ec3453506d97b2ab23c` |
| Движок старого клиента | Codex CLI 0.177.4, в демочате Go движок пока не подключён |
| Windows x64 | rustc и Cargo 1.100.1, локальная цель x86_64-pc-windows-gnu |
| Windows WebView2 | 159.0.4402.55 в поставке Rust, системная версия 158.0.4370.61 |
| Ubuntu 24.04 amd64 в CI | rustc 1.100.1, libwebkit2gtk-4.1-0 2.52.6-0ubuntu0.24.04.2 |
| Новый клиент | Go 1.26.5, Wails 2.17.2, Node.js 24.18.1, npm 11.16.0 |

## Сборка и тесты

[Обе сборки исходной версии](https://github.com/RZhurakovskiy/nexora-assist/actions/runs/49231297543) успешны. Версии Linux взяты из журнала этого запуска. Для повторения использовать отдельный клон на указанном SHA и команды [исходного процесса сборки](https://github.com/RZhurakovskiy/nexora-assist/blob/a4757e4907ea640954915b9ae4a70889657355f9/.github/workflows/windows.yml). На Windows выпуск собирается через MSVC и `pwsh -File ./package.ps1`, на Linux через `bash package-linux.sh`. Версия stable со временем меняется, для воспроизведения выбрать Rust 1.100.1.

Дополнительно на Windows проверена локальная сборка GNU с w64devkit и переносимым Rust. Изменения рабочей копии затрагивали только документы. В PowerShell из каталога исходников с доступными в PATH Cargo и GCC:

```powershell
$env:CARGO_PROFILE_DEV_DEBUG = '0'
$env:RUSTFLAGS = '-C link-self-contained=yes'
cargo rustc --locked -- -C "link-arg=-Wl,-u,nanosleep,--defsym,nanosleep64=nanosleep"
cargo rustc --locked --profile test -- -C strip=debuginfo -C "link-arg=-Wl,-u,nanosleep,--defsym,nanosleep64=nanosleep"
```

Для тестового EXE из второго шага задать NEXORA_ENGINE равным абсолютному пути к каталогу engine из поставки и передать `--include-ignored --test-threads=1`. Прошли 62 теста, ошибок и пропусков нет, время 15,09 с. Шесть интеграционных тестов используют локальные ответы модели и реальные процессы Codex. Проверены два параллельных запроса, десять профилей и перенос текста, отдельная история локального Dot, дополнения в потоке, управление чатами после перезапуска и снимок проекта в истории. Время тестов не измеряет скорость интерфейса.
