[English](README.md) | Português

# StompDesk

Editor no navegador para a Line 6 HX Stomp / HX Stomp XL, feito em React + TypeScript, conversando com a pedaleira por **WebUSB** no mesmo canal que o editor oficial usa. Construído em cima do protocolo mapeado pelo [HXtra](https://github.com/wisemandenny/hxtra) (GPL-3.0); por isso este projeto também é GPL-3.0.

## O que faz

- Lista os presets do setlist atual e troca de preset (`0x14`, librarian `0x01`).
- Lê o edit buffer (`0x16`) e mostra a cadeia em grade, como no Cortex Control: blocos com ícone da categoria, caminho A e caminho B, cada um com 8 posições e até 8 blocos no total. O caminho B sai e volta por dois pontos (split e join); clicando neles, o painel mostra onde o B sai e volta e os ajustes de cada um (balance; nível, pan e polaridade). O tipo do split (Y, A/B, Crossover, Dynamic) pode ser trocado ali: os knobs vão para o padrão do tipo novo (pelo edit buffer; conferido na pedaleira: os quatro tipos voltam do estado ao vivo com os knobs padrão).
- Liga/desliga blocos, mexe nos parâmetros e remove blocos; as edições vão para o edit buffer (`0x15`) com debounce de 350 ms.
- Move blocos arrastando (`0x2b`).
- Troca o modelo de um bloco e adiciona blocos em posições vazias, com um navegador de modelos por categoria (`0x28`); liga e desliga ao vivo (`0x29`).
- Footswitches FS1 a FS5: nome, cor do LED, latching ou momentâneo, e o que cada um liga e desliga; no painel do bloco, um seletor põe o bypass do bloco num footswitch (`0x21`, `0x38` a `0x3e`).
- Controladores: cada knob tem um botão para pô-lo sob EXP 1 e 2, FS1 a FS5, MIDI CC ou Snapshots, com mínimo, máximo e número do CC (`0x25`, `0x40` a `0x42`). As atribuições são lidas da tabela do próprio preset. Os comandos vão um de cada vez, espaçados: mandados em sequência rápida, congelaram a pedaleira num teste.
- Amp+cab num bloco só: o seletor cria o amp com o cab sugerido pelo HX Edit, e o painel do bloco mostra os knobs do cab, troca e remove o cab. Os ajustes do amp sobrevivem à troca de cab (a pedaleira zera, o app devolve).
- Backup do setlist inteiro num arquivo: cada preset como está gravado na pedaleira (`0x04` do librarian) e a lista de IRs (`0x0d`). Só lê, não muda nada na pedaleira.
- IRs: lista, envia um `.wav` (converte para 48 kHz e corta em 2048 amostras quando precisa), renomeia e apaga (`0x09`, `0x0a`, `0x0f` do librarian). O envio só termina quando a lista da pedaleira mostra o IR novo.
- Restaura um backup (`0x08` do librarian): você escolhe quais presets voltam, o app pode guardar antes um backup do estado atual, e cada slot é lido de volta e conferido byte a byte.
- Blocos favoritos: no painel de um bloco, "Salvar nos favoritos" guarda o modelo (e o cab, num amp+cab), os knobs como estão e se está ligado. Ficam neste navegador; dá para exportar e importar num arquivo. Ao clicar numa posição vazia, o grupo "★ Favoritos" do seletor insere o bloco: a pedaleira cria com os valores padrão (`0x28`) e o app manda de volta cada knob diferente (`0x1e`). Atribuições de controlador não vão junto.
- Copiar e colar blocos, como no HX Edit: botão direito num bloco, "Copiar bloco" (ou ⌘C com ele selecionado). A cópia fica guardada enquanto você troca de preset; cole por cima de outro bloco (botão direito ou ⌘V) ou num slot vazio (botão direito nele). Vai o modelo, o cab de um amp+cab, os knobs e se está ligado, pelo mesmo caminho dos favoritos. Atribuições de controlador não vão junto, e o looper não é copiado.
- Global EQ (primeira página das globais): a curva de resposta desenhada, liga/desliga, as três bandas com frequência, Q e ganho, low cut e high cut, e a volta ao padrão de fábrica (`0x4c` lê tudo de uma vez, `0x19` grava, `0x4d` reseta).
- Global Settings (`0x18`/`0x19`): lê as configurações globais da pedaleira por página (Ins/Outs, MIDI/Tempo, Footswitches, EXP Pedals, Preferences, Displays, Variax), com os nomes da tela da pedaleira, e grava cada mudança na hora, no tipo que a pedaleira espera. Onde o app não sabe o que um número significa, mostra o número.
- Presets na memória, pela lista: renomear (`0x06` do librarian), copiar e colar, trocar dois de lugar e apagar (`0x10`). Cada gravação é lida de volta e conferida byte a byte; antes de sobrescrever ou apagar um preset que tem conteúdo, o app guarda um backup dele em "Backups recentes" (os 20 mais recentes ficam no navegador, e cada um pode ser restaurado ou baixado; só se o navegador não conseguir guardar é que um arquivo é baixado). Apagar não desloca os outros presets; o apagado fica como "New Preset" e sem documento nenhum na pedaleira.
- Snapshots lado a lado: nome, LED, tempo, quais blocos ficam ligados em cada um e o valor dos knobs sob o controlador Snapshots, com destaque no que muda. Renomeia (`0x59`), troca o LED (`0x62`) e copia e cola o snapshot atual (`0x5a`, `0x5b`; colar leva o nome junto).
- Exporta presets como `.hlx`, o arquivo do HX Edit: o carregado (com a edição não salva, se houver) ou qualquer um da lista, como está gravado. Leva blocos e knobs, amp+cab, caminhos A e B, snapshots (blocos ligados e valores), footswitches, controladores, tempo e a tabela de IRs. Conferido contra 39 presets que existem nos dois formatos (os `.hlx` do HX Edit e os mesmos presets lidos da pedaleira): saem iguais, fora campos que mudam com a versão do HX Edit.
- Importa `.hlx` (⤒ num preset da lista): o arquivo vira o documento da pedaleira e é gravado naquele lugar como um colar, com backup antes e conferência byte a byte. Nos mesmos 39 presets, o documento montado sai igual ao que o HX Edit gravou na pedaleira (23 byte a byte; os outros só mudam a numeração interna dos controladores ou foram editados depois). Um cab sozinho do motor novo (3.50 em diante) também é importado: conferido na pedaleira com três presets que também estão num `.hls` do HX Edit (os 20 slots iguais). Também entram o FX Loop, o looper, o cab duplo, o cab antigo sozinho e o amp com cab antigo: o formato de cada um saiu de blocos montados na pedaleira, o do FX Loop também de quatro presets que já estavam nela, e um preset com cada tipo foi gravado no edit buffer e lido de volta igual. O que ainda não tem regra conferida (cab duplo de dois cabs antigos, amp com cab duplo, 3 Note Generator, preset de duas DSPs) é recusado com o motivo, sem chute.
- Entrada e saída do caminho A: clicando em IN ou OUT na cadeia abre o gate de entrada (ligado, threshold, decay) ou o pan e o level da saída. O menu do bloco (botão direito) diz se o liga/desliga dele segue os snapshots (o Snapshot Bypass do HX Edit). Desfazer e refazer (⌘Z, ⇧⌘Z, ou as setas ao lado do nome do preset) voltam pelas edições do preset carregado, até 50 passos; qualquer recarga recomeça. Os três vão pelo edit buffer; conferidos numa HX Stomp no preset 16 (2026-12-02): gate, threshold e level da saída voltaram como gravados, a flag de snapshot também, e desfazer a remoção de um bloco trouxe ele de volta com o mesmo modelo e os mesmos knobs.
- Setlists em `.hls`, o arquivo de setlist do HX Edit (menu ⋯): exporta todos os slots (os vazios como o "New Preset" do HX Edit) e importa um pelo diálogo de restauração, onde você escolhe quais presets entram; cada um é montado pelas regras do `.hlx` e conferido byte a byte, e os que as regras recusam aparecem na lista e ficam de fora. Conferido com um setlist do HX Edit 3.71 desta pedaleira: 122 de 126 presets importam (agora os 126, com o cab sozinho e o looper), e 114 voltam idênticos ao exportar de novo; os outros 8 só mudam em campos do HX Edit (`@favorite`, um `@uuid` vazio).
- Fica ouvindo o serviço de notificações: o que você muda na pedaleira aparece aqui.
- **Com firmware HXtra:**
  - espelho da tela ao vivo, com os LEDs dos footswitches (`0x52`, build com `HX_SCREEN_MIRROR=1`);
  - footswitches, knobs e botões da pedaleira clicáveis (`0x51`, build com `HX_USB_INPUT=1`).
  - snapshots 1 a 6 (HXtra "More snapshots") pelo MIDI CC 69 na porta USB-MIDI da própria pedaleira, via Web MIDI (botão "4 a 6"). Testado numa HX Stomp: a pedaleira troca e marca o preset como alterado. Pela USB ela informa só a posição dentro do banco (4 aparece como 1), então o app sabe o banco pelo que ele mesmo mandou; uma troca de banco feita no footswitch não aparece aqui.
  - **NAM A2 Lite:** o bloco 555 aparece com os dez knobs do HXtra (Input e Output em dB, Bass, Mid, Mid Freq, Q, Treble, High Cut, Polarity) e um seletor de captura pela lista de IRs. O painel mostra como a captura foi feita (o `input_level_dbu` e a loudness gravados no cabeçalho do `.wav`) e a correção que o HXtra aplica na entrada (11,5 dBu da HX Stomp menos o da captura).
  - **Capturas na lista de IRs:** cada slot é lido (`0x0b` do librarian) e as capturas ganham a marca NAM com a calibração. Um `.wav` de captura só é enviado como está: o app recusa converter a taxa ou cortar, que estragariam os pesos.
  - **Envia `.nam` direto:** o botão da aba IRs aceita o `.nam` e converte com o próprio conversor do HXtra (`src/lib/vendor/nam2ir-core.js`). Conferido: as quatro capturas da unidade de teste, convertidas aqui, têm o mesmo MD5 dos slots onde estão gravadas. Antes de enviar o app mostra o equipamento, quem capturou, a calibração e a loudness, e avisa se as mesmas amostras já estão num slot.
  - **`.hlx`:** o bloco NAM sai como o Xenomorph Fuzz Mono, com os valores dele, como o HXtra faz para o HX Edit manter o bloco. Os knobs extras do HXtra saem quando o bloco os guarda; ao importar um arquivo sem eles, entram com o padrão (medidor desligado, gate desligado).
  - **Metronome** (modelo 181), os knobs do medidor de compressão nos seis compressores, o gate dos blocos FX Loop e Return e o Input Sidechain do Noise Gate, com os nomes em verde-água, como na pedaleira.
  - **Global Settings do HXtra** (IDs 204 a 229): BPM, Breathing Line, Tuner, FS1 a FS5 Hold, FS6 a FS10 Function, Tap LED, cores de preset, Path A Out e uso de DSP. Só leitura: o firmware recusa gravá-las pelo USB (testado).
  - **Nomes reais** dos modelos (Deez One Mod vira Boss DS-1 Mod), opção no menu ⋯, com a tabela do HXtra.
  O app detecta sozinho se esses comandos existem; num firmware stock esses painéis somem. O HXtra é reconhecido pela resposta à configuração 204, que um firmware stock recusa.
- **Medidor de nível** pelo áudio USB da HX Stomp (ela aparece no computador como interface de 8 canais): guitarra na entrada, antes dos blocos (USB 7), e saída principal (USB 1/2). O Chrome só abre dois canais de uma entrada de áudio, então a entrada limpa precisa do `stomp-meter` (abaixo); sem ele, o app mede só a saída, com pico, RMS, pico retido e aviso de clip, de -60 a 0 dBFS como no Helix Native. O navegador pede permissão de microfone e o processamento de voz dele fica desligado. No bloco NAM, o mesmo sinal vira o nível que chega na captura, na escala dela: pico da entrada mais o Input mais a correção, comparado com a faixa em que a captura foi treinada (acima de 0 dBFS ela está fora do que aprendeu).
- Nomes reais dos modelos e dos parâmetros, com faixa e unidade, lidos do HX Edit instalado na sua máquina (veja abaixo).
- Salvar na memória da pedaleira (0x47), trocar de snapshot (0x58) e mexer num knob ao vivo (0x1e): mapeados do HX Edit e testados numa HX Stomp.
- Interface em inglês e português, no idioma do navegador, com troca no menu ⋯.
- Modo demo, que simula uma pedaleira para testar sem hardware.

O mapa completo dos comandos, tirado do binário do HX Edit 3.82, está em [docs/hx-edit-protocol.md](docs/hx-edit-protocol.md).

## O que não faz (ainda)

- Knobs inteiros e liga/desliga ainda não foram testados no 0x1e; por enquanto vão pelo edit buffer inteiro.

## Medidor da entrada (stomp-meter)

Um programinha para macOS, em `helper/stomp-meter`, abre os 8 canais da HX Stomp pelo Core Audio e manda o pico e o RMS de cada um, umas 10 vezes por segundo, para o app por um WebSocket em `127.0.0.1:7425`. Só esses números saem dele: nada é gravado. Só aceita páginas do próprio computador (localhost) e o app publicado (`https://stomp-desk.vercel.app`); outra origem só com `--allow-origin`.

```bash
npm run meter
```

Compila com o `swiftc` das Command Line Tools e roda. Na primeira vez o macOS pede acesso ao microfone para o Terminal. Com ele rodando, o botão Medidor do app usa os 8 canais; se ele fecha, o app volta para o que o Chrome abre. Ele espera a pedaleira aparecer e reabre sozinho se ela for desligada e religada.

- `helper/stomp-meter/stomp-meter --list` lista as entradas de áudio.
- `--device "nome"` escolhe outra entrada (para testar sem a pedaleira, por exemplo o microfone do Mac).
- `--demo` não abre áudio: inventa 8 canais, com uma palhetada a cada 2 s no canal 7 e a saída em 1/2.

## Catálogo de modelos

Os nomes e definições são dados da Line 6 e **não vêm neste repositório**. O app lê do HX Edit instalado:

- Rodando local: `node scripts/import-catalog.mjs` gera `public/catalog.local.json` (no `.gitignore`), e o app carrega sozinho.
- Ou, na tela do editor, "Carregar do HX Edit…" e escolha a pasta `HX Edit.app/Contents/Resources`.

## Aba em segundo plano

O heartbeat que mantém a conexão (a pedaleira derruba o stream depois de uns 4 s sem ele) vem de um worker, porque o Chrome segura os timers de uma aba escondida. Teste em 2026-12-01, HX Stomp conectada, aba escondida por 400 s: o maior intervalo do heartbeat foi 260 ms e a conexão continuou de pé. No mesmo teste, um timer comum da página foi atrasado para 1 vez por segundo (o mínimo do Chrome para abas escondidas), mas não chegou ao limite de 1 vez por minuto que o Chrome aplica depois de 5 minutos. Ou seja: o teste prova que a conexão aguenta, não que o worker tenha sido indispensável nesse caso.

## Rodar

```bash
npm install
npm run dev     # http://localhost:5199
npm test
```

Use Chrome ou Edge no desktop (WebUSB). Feche o HX Edit antes de conectar: só um programa por vez segura a interface USB. WebUSB só funciona em `localhost` ou HTTPS.

## Publicar (Vercel)

O app é estático: o Vercel builda a partir do repositório com o `vercel.json` (Vite, `npm ci`, `npm run build`, saída em `dist`). WebUSB pede HTTPS, que o Vercel já dá.

O site usa o Web Analytics e o Speed Insights do Vercel (`@vercel/analytics` e `@vercel/speed-insights`): só visitas e tempos de carregamento, sem cookies e sem nada da pedaleira. Cada um só conta depois de ligado no projeto, no painel do Vercel.

O `public/catalog.local.json` é dado da Line 6 e **não pode ir para o site**. Ele está no `.gitignore` e no `.vercelignore`, e o build o apaga de `dist` mesmo quando ele existe na pasta (plugin `drop-local-catalog` no `vite.config.ts`). No site publicado, cada pessoa carrega o catálogo do próprio HX Edit pelo "Carregar do HX Edit…".

Se o endereço publicado mudar, atualize `publishedOrigins` em `helper/stomp-meter/main.swift`.

## Estrutura

| Arquivo | Papel |
|---|---|
| `src/lib/usb.ts` | transporte WebUSB: cabeçalhos, streams com seq/janela/heartbeat, roteamento entre streams |
| `src/lib/device.ts` | serviços editor/librarian/notify, requisições MessagePack, detecção de recursos HXtra |
| `src/lib/msgpack.ts` | codec que preserva chaves inteiras, str vs bin e float32 |
| `src/lib/preset.ts` | blob `l6-helix`: tabela de offsets, seções copiadas byte a byte quando não mudam |
| `src/lib/mirror.ts` | decodificação dos frames RLE (RGB565, coluna a coluna, de baixo para cima) |
| `src/lib/input.ts` | eventos de UI de 8 bytes para footswitches, knobs e botões |
| `src/lib/demo.ts` | pedaleira simulada |

## Testes

```bash
npm test
```

Roda sem pedaleira: uma HX Stomp falsa no nível da USB ([src/lib/__tests__/fakeUnit.ts](src/lib/__tests__/fakeUnit.ts)) fala o mesmo transporte da de verdade e responde cada comando como a pedaleira respondeu nos testes, recusando o que ela recusa. Os testes cobrem o serviço inteiro (conexão, presets, blocos e knobs, biblioteca e IRs, footswitches, controladores, globais, presets na memória, snapshots) e a própria bateria abaixo.

Na pedaleira, o item **Testes na pedaleira** roda uma bateria no aparelho conectado ([src/lib/hwtest.ts](src/lib/hwtest.ts)). As leituras não mudam nada. Os testes de gravação são opcionais e só usam as áreas de teste: o preset 16 (no edit buffer, descartado no fim), o preset 126 (gravado com os próprios bytes e conferido byte a byte) e o primeiro slot de IR vazio a partir do 101. Só rodam se essas áreas estiverem vazias e se nada estiver por salvar; no fim, a pedaleira volta ao preset em que estava. Na HX Stomp com HXtra (2026-12-02): 20 de 20, com os testes de presets na memória e de snapshots.

## Licença

GPL-3.0 (veja [LICENSE](LICENSE)), a mesma do HXtra, de onde vem parte do protocolo. Não usa código da Line 6; o catálogo de modelos é lido do HX Edit instalado na sua máquina e não vai no repositório.
