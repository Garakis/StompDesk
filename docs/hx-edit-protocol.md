# Protocolo do HX Edit (engenharia reversa)

Mapeado em 2026-11-30 a partir do **HX Edit 3.82 para macOS** (binário universal, fatia arm64, com símbolos C++). Complementa o que o [HXtra](https://github.com/wisemandenny/hxtra) já tinha documentado em `tools/hx_ctl.py`. Só fatos de interoperabilidade; nenhum código da Line 6 está neste repositório.

## Como foi feito

1. Os três serviços são classes C++ com símbolos: `HelixEditorService`, `HelixLibrarianService`, `HelixNotifyService`.
2. Todo comando passa por `HelixCmdDispatcher::DispatchCommand(u16 serviço, u8 comando, L6Variant params, L6Variant resultado)`. O número do comando é o valor de `w2` na chamada.
3. As chaves do mapa MessagePack aparecem como `mov w9, #chave` (com `movk w9, #n, lsl #16` para a ordem de inserção) antes de `L6Dictionary::operator[]`.
4. **Validação do método:** para `loadDevicePreset` a extração dá comando 0x14 com chaves 0x6b e 0x6c, exatamente o que o HXtra testou na pedaleira.

Para refazer: `lipo -thin arm64`, depois `nm -n` + `objdump -d` no intervalo de cada método e procurar a chamada a `DispatchCommand`.

## Serviço editor (6)

| Cmd | Método no HX Edit | Chaves | Situação |
|---|---|---|---|
| 0x14 | loadDevicePreset | 0x6b setlist, 0x6c preset | testado (HXtra) |
| 0x15 | setPreset (edit buffer inteiro) | 0x6e blob | testado (HXtra) |
| 0x16 | getPreset | | testado (HXtra) |
| 0x17 | getCurrentPreset, getPresetName, isEditBufferModified, getDspLoad | | testado (HXtra) |
| 0x18 / 0x19 | getGlobalSetting / setGlobalSetting | | |
| 0x1c | clearBlock | 0x62 bloco, **depois** de um 0x4e (setCursor) selecionando o mesmo bloco | confirmado pelo tonepush |
| 0x1e | setObjectParam | 0x62 objeto, 0x1d true, 0x1a sub-endereço (0 o modelo, 1 o cab de um amp+cab; 2 é recusado), 0x1c índice do knob, 0x77 valor | **testado** com os knobs 0 e 3 e com knobs do cab. O valor tem que manter o tipo (float32) |
| 0x21 | getFootswitchInfo | `{0x66 footswitch, contando de 1}` devolve `{102 footswitch de 0, 109 nome ou nil, 66 cor do LED (índice; nil = automática), 65 momentâneo, 67 [{68 tipo: 1 bypass, 2 parâmetro; 59; 66 cor RGB acesa; 69 {98 bloco, 26 sub, 28 parâmetro, 29, 109 nome mostrado}}]}`. **Testado** |
| 0x24 | getControllerInfo | não usar: segundo o tonepush, devolve a fonte na chave errada e sempre a faixa padrão. A tabela do preset (seção 4) é a fonte certa | |
| 0x25 | assignController | `{0x62 bloco, 0x1a sub, 0x1c parâmetro, 0x1d true, 0x4a fonte, 0x47 4 (0 para tirar), 129 false}`. Fontes na Stomp: 0 nenhum, 1 e 2 EXP, 3 a 7 FS1 a FS5, 8 MIDI CC, 9 Snapshots. Trocar a fonte mantém a faixa | **testado** |
| 0x27 | createBlock | 0x38, 0x39, 0x62, 0x78, 0x32, 0x1b | |
| 0x28 | setBlockModel, setSplitModel, setJoinModel | 0x62 bloco, 0x64 {23 amp+cab, 25 modelo, 26 cab ou -1} -> {13: 1, 24: entrada nova do slot} | **testado**: troca o modelo, cria um bloco numa posição vazia e monta amp+cab (23 true; tipo 33 com cab de IR de microfone, 18 com cab clássico; knobs do cab em body[12]). A pedaleira preenche os valores padrão e **zera os knobs** da metade que não mudou: o app devolve os valores depois, pelo 0x1e |
| 0x29 | enableObject | 0x62 bloco, 0x3b ligado | **testado** |
| 0x2a | setInputSource / setOutputSink | | |
| 0x2b | moveBlock | 0x4b de, 0x4c para | testado (HXtra) |
| 0x2d | getObjectInfo | 0x62 objeto -> {13: objeto, 24: bloco} | **testado** |
| 0x2e / 0x2f | moveSplit / moveJoin | | |
| 0x30 | getCommandInfo | | |
| 0x38 / 0x39 | assignFootswitchBypass / clearFootswitchBypass | `{0x62 bloco, 0x66 footswitch de 0}` | **testado** |
| 0x3a | setMomentaryFootswitch | `{0x66, 0x41 momentâneo}` | **testado** |
| 0x3b / 0x3c | nome customizado do footswitch / limpa | `{0x66, 0x6d nome\0}` / `{0x66}` | **testado** |
| 0x3d / 0x3e | cor do LED / volta para automática | `{0x66, 0x42 índice}` / `{0x66}`. Índices como o HX Edit lista: 0 automática, 1 branco, 2 vermelho, 3 laranja escuro, 4 laranja claro, 5 amarelo, 6 verde, 7 turquesa, 8 azul, 9 violeta, 10 rosa, 11 apagado (tonepush) | **testado** com 6 |
| 0x40 | setControllerMIDICC | `{0x62, 0x1d, 0x1a, 0x1c, 0x47 número do CC}` | **testado** |
| 0x41 / 0x42 | setControllerMinVal / MaxVal | `{0x62, 0x1d, 0x1a, 0x1c, 0x77 valor}`, nas unidades do parâmetro e no tipo dele | **testado** |
| 0x43 / 0x44 | assignCommand / setCommandParam (command center) | | |
| 0x47 | saveToDevice | 0x6b setlist, 0x6c preset, 0x6d nome terminado em `\0` | **testado**: sem o `\0`, um nome mais curto só sobrescreve o começo do antigo |
| 0x48 a 0x4d | global EQ | | |
| 0x4e | setCursor | 0x13, 0x14, 0x16, 0x17, 0x18, 0x28, 0x62, 0x19 | |
| 0x50 | getAllObjectIDs | | não existe na HX Stomp (erro -45) |
| 0x51 / 0x52 | (livres no HX Edit; o HXtra usa para entrada de UI e espelho de tela) | | testado (HXtra) |
| 0x53 / 0x54 | copyObject / paste* | | |
| 0x55 / 0x56 | getGlobalState / setGlobalState | | |
| 0x57 | reboot | | |
| 0x58 | recallSnapshot | 0x5c snapshot (0 = snapshot 1) | **testado** |
| 0x59 a 0x5b | renomear, copiar e colar snapshot | | |
| 0x5c a 0x5f | copiar e colar command center | | |
| 0x60 a 0x62 | pedal de bypass, cor do LED do snapshot | | |
| 0x63 | getMIDIClockState | | |
| 0x66 | setBlockSnapshotBypass | | |
| 0x76 / 0x77 | loadFavorite / saveFavorite | | |
| 0x79 | scheduleRestore | | |
| 0x7a / 0x7b | comportamento do pedal de bypass, snapshot do controller | | |

Testes na HX Stomp (firmware stock, 2026-11-30) seguiram a regra de não deixar rastro: tudo foi desfeito e o preset recarregado no fim.

- **Teste do 0x47:** feito no último slot do setlist (126, um "New Preset" vazio), com backup antes. No fim, o slot ficou idêntico ao backup, byte a byte.
- **Testes de IR (0x09, 0x0a, 0x0f):** feitos primeiro no slot de IR 3, que estava vazio (a bateria hoje usa o primeiro slot vazio a partir do 101), com um IR neutro (1.0 seguido de silêncio, 1024 amostras). Enviado, renomeado e apagado; os dois IRs que já existiam não mudaram.
- **Testes de gravação (0x05, 0x08):** feitos no slot 126 (um "New Preset" vazio), lido antes com 0x04. No fim, o slot ficou idêntico ao original, byte a byte.
- **Controladores (0x25, 0x40, 0x41, 0x42):** testados um por vez no preset 16 vazio, com a pedaleira respondendo depois de cada um. **Atenção:** a primeira rodada, com os seis comandos a 300 ms um do outro e uma leitura do edit buffer entre eles, **congelou a pedaleira** (tela inclusive, precisou tirar a fonte). Um por vez, nenhum travou. O app manda esses comandos um de cada vez, com pelo menos 400 ms entre eles, e a faixa só quando você termina de digitar. A tabela do preset (seção 4) é `[fonte] -> [{0 posição, 1 {0 fonte, 1 tipo ou número do CC, 2 mín, 3 máx, 5 bloco, 6 {28 sub, 29 parâmetro, 41 ajuste do modelo}}}]`.
- **Footswitches (0x21, 0x38 a 0x3e):** gravações testadas no preset 16 vazio, com um bloco criado só para isso, e descartadas recarregando o preset. A leitura (0x21) foi conferida contra um preset de verdade, com nome, cor, bypass e parâmetros atribuídos.
- **Amp+cab (0x28 com 23 true, 0x1e com sub-endereço 1):** testado no preset 16 vazio com o German Mahadeva, os cabs 4x12 Uber V30 e 1x12 Lead 80. O amp de cada modelo traz dois cabs sugeridos nos arquivos do HX Edit (`cablink` clássico e `ircablink` de IR de microfone); o app usa o de IR primeiro.
- **Testes de bloco (0x28, 0x1e, 0x29):** feitos no preset 16, que estava vazio, e descartados recarregando o preset.
- **ID de objeto = posição no `preset[0][22]`:** 1 a 8 caminho A, 9 saída A, 10 split, 11 a 18 caminho B, 19 join. Confirmado varrendo 0x2d.
- **0x17 também devolve o snapshot atual** na chave 0x5c.
- **Erros:** -45 é comando desconhecido; -3 é parâmetro inválido (por exemplo, float64 onde a pedaleira guarda float32).
- **Notificações (serviço 4)** chegam como `{105: tipo, 106: dados}`:
  - 42: snapshot mudou, `{92: n}`;
  - 49: bloco ligado ou desligado, `{98: objeto, 59: ligado}`;
  - 30: parâmetro mudou, com as mesmas chaves do 0x1e;
  - salvar (0x47) gera uma sequência de notificações: 22 `{118: 28, 119: preset}`, 4 `{107, 108}`, 5 `{..., 116: uuid}` e 6 `{..., 109: nome}`.

As listas de chaves vêm de leitura estática e podem incluir chaves de ramos que não rodam sempre. O que não está marcado como testado precisa ser confirmado com a pedaleira.

## Serviço librarian (2)

| Cmd | Método |
|---|---|
| 0x00 | updateSetlistCache |
| 0x01 | updatePresetCache: lista de presets. **A posição no array é o slot**; a chave de cada entrada é outro número (no teste, o slot 0 tinha chave 7). O `hx_ctl.preset_names` do HXtra ordena pela chave e embaralha a lista |
| 0x02 | movePreset, setSetlistPresetNames |
| 0x03 | setSetlistName |
| 0x04 | getPreset: `{0x6b setlist, 0x6c preset}` devolve o documento como está **gravado** no slot, sem carregar. **Testado**: os 126 presets em 1,2 s. Difere do edit buffer (0x16) mesmo sem edição, porque o edit buffer é gerado do estado ao vivo |
| 0x05 | grava um documento num slot: `{0x6b, 0x6c, 123 false, 124 false, 125 0, 0x6e documento}`. **Testado**: grava o conteúdo byte a byte, mas não muda o nome da lista |
| 0x06 | setPresetName: `{0x6b setlist, 0x6c preset, 0x6d nome\0}`. **Testado**: a lista mostra o nome novo |
| 0x08 | grava um documento com nome: as chaves do 0x05 mais 0x6d nome terminado em `\0`. **Testado**: conteúdo byte a byte e nome na lista. Responde "aceito" (status 1); para saber se gravou, leia o slot de volta com 0x04 |
| 0x09 | setIR: `{0x70 slot, 0x71 soma das palavras u32 LE, 0x6d nome\0, 0x72 1, 0x73 código, 123 false, 124 false, 125 0, 0x6e amostras float32 LE}`. A pedaleira guarda 0x72 × 256 × 2^0x73 amostras (código 2 = 1024, 3 = 2048). **Testado**: as amostras vão como **str16**, como no tráfego do HX Edit capturado pelo tonepush; como bin16 a pedaleira recusa (erro -3). O MD5 que a lista devolve bate com o das amostras enviadas |
| 0x0a | setIRName: `{0x70 slot, 0x6d nome\0}`. **Testado** |
| 0x0b / 0x0c | getIR / getIRInfo, getIRName |
| 0x0d | updateIRCache: `{0x65: 2}` lista os IRs, cada um `{0x70 slot, 0x6d nome, 0x68 MD5 do conteúdo gravado}`. **Testado** |
| 0x0f | deleteIR: `{0x70 slot}`, seguido de END. **Testado** |
| 0x10 | deletePreset: `{0x6b, 0x6c}`. **Testado** no slot 126: o nome vira "New Preset", a lista continua com 126 entradas e nenhum outro preset se desloca. O slot fica **sem documento**: o 0x04 nele responde sem o preset. Gravar com 0x08 devolve o documento |
| 0x67 / 0x68 | begin / endSetlistUpload |
| 0x6b / 0x6c | getPartitionFile / getPartitionInfo |
| 0x6d a 0x6f | user model defaults: get, set, clear |
| 0x70 a 0x78 | favoritos |
| 0xfe / 0xff | END e BEGIN: delimitam uma operação de IR. A preparação do HX Edit é END, lista de setlists (0x00), lista de presets, 0x70 sem parâmetros, lista de IRs e BEGIN. Sem END depois do envio, a pedaleira fica em "transferring data". **Testado** |

## Dados de modelos (pasta Resources do HX Edit)

- `Helix.sym`: array JSON. **A posição de cada entrada é o número do modelo** que a pedaleira grava no bloco do preset (`body[24][25]`). Confere com o HXtra: 555 = `HD2_DistXenomorphFuzzMono`. Cada entrada lista os parâmetros na ordem em que o preset guarda os valores.
- `*.models`: definição de cada modelo (`symbolicID` sem o sufixo Mono/Stereo), com nome, categoria, faixa e `displayType` de cada parâmetro. `valueType` 0 é inteiro, 1 é float e 2 é booleano. Parâmetros que começam com `@` são internos do editor.
- `HX_ModelCatalog.json`: árvore do navegador de modelos, com nome e cor das categorias.
- 829 dos 833 símbolos têm definição. Ficam de fora dois "filler" (um deles, o 572, é o que o HXtra usa no Kit Probe) e o Dlx Room.

## O que outros projetos já confirmaram

Projetos abertos que falam o mesmo protocolo (tópico `hx-stomp` no GitHub). Nenhum código deles está aqui; só os fatos de protocolo, citados.

- **[crmne/tonepush](https://github.com/crmne/tonepush)** (MIT, Rust): diz cobrir tudo o que o HX Edit faz numa HX Stomp 3.80, verificado no hardware. Fonte das linhas acima marcadas "confirmado pelo tonepush" e destes pontos:
  - **Biblioteca (serviço 2):**
    - 0x04 lê um preset de qualquer slot sem carregar (serve para backup);
    - 0x05 e 0x08 gravam um preset inteiro num slot (o 0x08 com nome);
    - 0x06 renomeia;
    - 0x10 esvazia um slot.
  - **IRs:**
    - 0x0d lista os IRs (com o MD5 do que está gravado);
    - 0x09 envia um IR, com amostras float32 na chave 0x6e, soma das palavras u32 na 0x71, tamanho em 0x72 × 256 × 2^0x73, e resposta assíncrona;
    - 0x0a renomeia, 0x0f esvazia.
  - **Cuidados que eles mediram:**
    - **ACK das notificações:** a pedaleira para de mandar notificações depois de uns 4 KB sem ACK (quadro 0x08). O StompDesk já manda ACK a cada mensagem lida.
    - **Travamento:** uma sessão largada no meio pode travar a pedaleira até tirar a fonte de 9 V. Desconectar só a USB não basta.
    - **IR maior que o declarado:** também trava a pedaleira.
- **[john-baxter-dev/fretwire](https://github.com/john-baxter-dev/fretwire)** (Apache-2.0, Rust, Linux): editor completo; tem capturas reais de pareamento amp/cab, IR e atribuição de footswitch, e lê o catálogo do HX Edit do próprio usuário, como o StompDesk.
- **[jonsolberg/hxstompcontrol](https://github.com/jonsolberg/hxstompcontrol)** (GPL-3.0, navegador e Android): pedaleira na tela por MIDI e editor de arquivos `.hlx`/`.hls`. Ainda não edita ao vivo pela USB.
- **[allansomensi/openhx](https://github.com/allansomensi/openhx)** (Rust): lista e seleciona presets; documentação do protocolo em `docs/protocol/`. O README diz MIT, mas o repositório não tem arquivo de licença.

## Global Settings (testado numa HX Stomp, 2026-12-01)

- `0x18 {0x76 id}` lê uma configuração e responde `{0x76 id, 0x77 valor}`. `0x19 {0x76 id, 0x77 valor}` grava; vale na hora e fica na pedaleira. O valor tem de ir no tipo que a pedaleira guarda (bool, inteiro ou float32), senão ela responde -3 (tonepush descreveu os dois comandos).
- Na HX Stomp 3.80 com HXtra, os IDs 0 a 136 respondem; 137 a 149, 180, 230 e 300 dão -3. O espaço tem buracos: 150 e 160 voltam vazios, 192 a 203 são o Global EQ (199 = 45.0, 200 = 20100.0, o high-cut em Hz; 203 = EQ ligado), e 204 é a primeira das configurações virtuais do HXtra (0xcc em `tools/setting_ids.py`). O 64 (Clock Source) volta vazio.
- Os nomes vêm da tabela de rótulos do próprio firmware (`Page\nName`, 27 bytes por ID; o HXtra achou onde fica em `tools/patch_menu.py`), lida de uma imagem stock 3.80: 9 MIDI Base Channel (0 = canal 1), 10 MIDI Thru, 11 MIDI Over USB, 12 PC Rx, 13 Receive MIDI Clock, 14 Tempo Select, 15 Global BPM (float), 16 Preset BPM (float), 26 Tap Tempo LED, 27 Preset Numbering, 76 Send MIDI Clock, 77 PC Tx, 95/96 EXP/FS Tip e Ring, 97 a 99 FS3 a FS5 Function, 129 TAP Function, entre outros. O 86 não tem nome na tabela e vale 440.0: é a referência do afinador.
- Os rótulos dos valores (o que cada número de uma lista quer dizer) não estão nessa tabela. O app só dá nome aos que sabemos; o resto aparece como número.
- Gravação testada pelo painel: a referência do afinador (ID 86) foi de 440 para 441, a tela da pedaleira mostrou 441 Hz, e voltou para 440. Uma gravação de uma global não marca o preset como alterado.
- O edit buffer (`0x16`) de um preset limpo difere da cópia gravada (`0x04` do librarian) em 56 bytes da seção 4 (a tabela de controladores): é o jeito como a pedaleira serializa, não uma edição.

## Blocos favoritos (testado numa HX Stomp, 2026-12-01)

- O HX Edit guarda favoritos no computador; a pedaleira não tem comando para isso. O StompDesk faz igual, no navegador.
- Inserir um favorito usa só comandos já testados: `0x28` cria o bloco com os valores padrão do modelo e `0x1e` manda cada knob que difere. Num teste, um Deluxe Comp salvo do preset 01C entrou no preset 16 com os 10 knobs iguais aos do favorito, lidos de volta do edit buffer, incluindo os 4 que diferem do padrão (Threshold, Attack, Release, Level).

## Global EQ (testado numa HX Stomp, 2026-12-01)

- `0x4c {}` (HX Edit getGlobalEQState) responde `{63 ligado, 55 [11 floats]}`. Os 11 são, em ordem: Low Freq, Low Q, Low Gain, Mid Freq, Mid Q, Mid Gain, High Freq, High Q, High Gain, Low Cut, High Cut. São as Global Settings 190 a 200, valor por valor; a 203 é o liga/desliga. Na unidade testada: 109 Hz, 0.707, 0.006 dB, 2000 Hz, 0.707, 0, 8000 Hz, 0.707, 0, 45 Hz, 20100 Hz (high cut no máximo = desligado), EQ desligado.
- Gravar é `0x19` em cada ID, como qualquer global (float32; o 203 é bool). `0x4d {}` (resetGlobalEQ) volta ao padrão e responde no formato do `0x4c`; não foi rodado na unidade, para não apagar o EQ do usuário.
- A 201 volta vazia e a 202 vale 1; o que são ainda está em aberto.

## Presets na memória e snapshots (testado numa HX Stomp, 2026-12-02)

- **Renomear, colar, trocar e apagar** rodaram nos presets 16 e 126, com os dois devolvidos byte a byte no fim. Trocar é ler os dois com 0x04 e gravar cada um com 0x08 no lugar do outro; se um deles está apagado (sem documento), o outro vai para lá e o lugar antigo é apagado com 0x10.
- **Snapshots no preset (seção 10):** `{10: [registros]}`, um por snapshot: `0` válido, `1` [11 × [13, false, [7 valores]]], `2` [[flag, posição do controlador, valor]] (posição 64 = sem uso), `3` [20 × [?, ligado]] alinhado com `preset[0][22]`, `4` nome, `5` tempo (float32), `12` cor do LED (0 = automática), `14` bool. A posição do controlador é a chave `0` da entrada na tabela de controladores (seção 4); a fonte 9 é o controlador Snapshots.
- **Editor `0x59` renameSnapshot** `{0x5c snapshot, 0x6d nome}`, **`0x62` setSnapshotLEDColor** `{0x5c, 0x42 cor}`, **`0x5a` copyCurrentSnapshot** e **`0x5b` pasteToCurrentSnapshot** `{}`: testados no edit buffer do preset 16 e descartados. Colar leva o nome do snapshot copiado junto.

## Arquivo .hlx do HX Edit (conferido em 2026-12-02)

O `.hlx` é JSON (`schema: "L6Preset"`, `version: 6`, `data.device` 2162694 numa HX Stomp, `data.device_version` = seção 7 chave 35). O mapa abaixo saiu de 39 presets que existem nos dois formatos: os `.hlx` que o HX Edit gravou e os mesmos presets lidos da pedaleira depois de importados. Exportando do documento da pedaleira com estas regras, os 39 saem iguais ao arquivo do HX Edit, fora `@snapshot_disable`, `@guitarpad` e os níveis de corda da Variax, que só aparecem em versões mais novas do HX Edit, e um IR que é outro na pedaleira.

- **Blocos:** `data.tone.dsp0.blockN`, numerados em ordem de cadeia (caminho A, depois B). `@path` é o caminho e `@position` a posição nele (slot 1 a 8 do caminho A = 0 a 7; slot 11 a 18 do B = 0 a 7). `@model` é o id do `.models` (sem Mono/Stereo quando o modelo tem as duas variantes; aí `@stereo` diz qual). Os knobs vão pelo id de parâmetro, na ordem do `Helix.sym`; knobs que só existem no `.models` (o pan de uma variante estéreo) vão com o valor padrão.
- **`@type`:** 0 efeito, 1 amp sozinho, 3 amp com cab, 5 bloco de IR (com `@uuid` = chave 27 do slot, o MD5 do IR), 7 delay e reverb. **`@trails`** é o valor que delay e reverb guardam além dos nomeados. Amp leva `@bypassvolume: 1`.
- **Amp+cab:** o cab vira um nó `cabN`, e o amp aponta para ele com `@cab`.
- **`@no_snapshot_bypass`:** seção 10 chave 13, um booleano por slot; `false` = o bypass do bloco fica fora dos snapshots.
- **Entradas, saídas, split e join:** sempre presentes. `inputA` = slot 0 (`@input` chave 5, knobs noiseGate, threshold, decay); `outputA` = slot 9 (`@output` chave 6, pan, gain); slot 10 traz `inputB` (14) e o split (15: modelo 8, posição 13 - 1, ligado 10); slot 19 traz `outputB` (16) e o join (17). Sem valores guardados, o arquivo leva os padrões do modelo.
- **Footswitches** (seção 3 chave 8, uma lista por switch): `{10 ordem, 11 {0 tipo (1 bypass, 2 parâmetro), 5 rótulo, 6 cor RGB, 7 ligado, 8 slot, 9 {28 sub, 29 parâmetro}}, 12 momentâneo, 14 nome, 15 tem cor própria, 16 cor}`. Um bypass vira `footswitch.dsp0.blockN` com `@fs_index` = switch + 1; um parâmetro leva os mesmos campos `@fs_*` na entrada de controlador. `@fs_primary` marca a primeira entrada do switch.
- **Controladores** (seção 4): `controller.dsp0.<nó>.<parâmetro> = {@min, @max, @controller = fonte (mesma ordem da pedaleira: 1 e 2 EXP, 3 a 7 FS1 a FS5, 8 MIDI CC com @cc, 9 Snapshots), @snapshot_disable = chave 13}`. O nó pode ser `outputA` (slot 9).
- **Snapshots:** `snapshotN` com `@name`, `@tempo`, `@valid`, `@ledcolor` (12), `@custom_name` (14), `blocks.dsp0.blockN` = o estado de cada slot (chave 3) e `controllers.dsp0.<nó>.<parâmetro> = {@fs_enabled, @value}` a partir da chave 2 (`[estado, posição do controlador, valor]`). O split só entra em `blocks` quando o caminho B está em uso.
- **Outros:** `global.@tempo` = seção 5 chave 16, `@topology0` "SABJ" com caminho B e "A" sem; `variax` sai da seção 5 (45 a 56, 111 a 116); `irUuidTable` = seção 12, o MD5 de cada slot de IR com chave de três dígitos.

### Do .hlx para o documento (importar)

O caminho inverso usa o mesmo mapa e mais o que o arquivo não diz:

- **Tipos:** o JSON não distingue inteiro de float; o `valueType` do `.models` diz (0 inteiro, 1 float32, 2 booleano).
- **Classe do motor (chave 9 do slot):** 1 efeito, 8 delay e reverb (com trails no fim dos valores e a contagem da chave 3 uma a menos), 9 FX Loop (mesmo formato do 8), 15 cab antigo sozinho, 17 amp sozinho, 18 amp com cab antigo, 19 e 20 IR de 1024 e 2048 amostras, 31 cab sozinho do motor novo, 32 cab duplo, 33 amp com cab do motor novo. O looper não tem classe de bloco: é um slot de outro tipo (ver "Looper, FX Loop, cab duplo e cab antigo").
- **Topo do documento:** seção 0 chave 21 = 1 com caminho B; seção 3 chave 7 = `@pedalstate`; seção 6 = `{98 slot do cursor, 26 0}`; seção 10 = `{6 snapshot atual, 7 0, 8 número de controladores, 9 20, 10 registros, 13 flags}`; seção 2 é sempre zero, gravada com inteiros largos (int16 e uint8). Os controladores são numerados por fonte e depois pela ordem na cadeia. Strings da seção 7 e da tabela de IRs levam `\0` no fim.
- **Firmware:** a seção 7 chave 35 é a versão da pedaleira, não a do arquivo.
- **Na pedaleira (2026-12-02):** o `MCK Mega CHORUS.hlx` montado pelo app saiu idêntico, byte a byte, ao documento que o HX Edit tinha gravado ao importar o mesmo arquivo. Gravado no preset 126, conferido, carregado sem erro e o 126 devolvido como estava.

## Caminho B, split e join (testado numa HX Stomp, 2026-12-02)

- Os caminhos A e B têm 8 posições cada; o limite é de 8 blocos no total. Um bloco em A5 e outro em B5 convivem (movido com 0x2b de A6 para B5, embaixo de A5 ocupado).
- Mover um bloco para o B faz a pedaleira posicionar o split e o join sozinha (no teste: antes da posição 5 e na saída). Um bloco criado direto no B com 0x28 deixa os dois em 0.
- O split (slot 10, chave 15) e o join (slot 19, chave 17) mudam pela escrita do edit buffer (0x15): posição (chave 13) e valores (chave 7) voltam como foram escritos.
- **Cuidado:** um 0x2b para uma posição ocupada foi recusado (-1) e o bloco de origem sumiu; um 0x2b seguinte, de um lugar vazio, deixou o estado ao vivo da pedaleira quebrado (todo preset carregado vinha com restos do teste) até desligar e religar. A memória não foi afetada. O app só manda 0x2b de um bloco para um lugar vazio.


## HXtra no editor (conferido numa HX Stomp com HXtra, 2026-12-02)

- **Configurações virtuais:** o `0x18` lê os IDs 204 a 229 (0xcc a 0xe5 em `tools/setting_ids.py`) como qualquer outro; o 209 (0xd1, removido) dá -3, e num firmware stock todos dão -3. Os valores batem com os bits dos contêineres 105 a 113, que o `0x18` também devolve (109 = 778 = cor 10, tipo 0, velocidade 3; 204 a 229 dizem o mesmo). A gravação pelo `0x19` é recusada, como as fontes do HXtra previam: o 215 (cor da Breathing Line) deu -3 e o contêiner 109 deu -21, e os dois continuaram com o valor de antes. Pelo USB elas são só leitura.
- **Áudio USB no Chrome:** a HX Stomp tem 8 canais de entrada no macOS, mas o `getUserMedia` do Chrome só entrega 2 (`getCapabilities().channelCount.max = 2`; pedir 8 dá `OverconstrainedError`). Pelo navegador o medidor só vê o USB 1/2 (a saída principal). Para a guitarra limpa o app usa o `helper/stomp-meter`, que abre os 8 canais pelo Core Audio e manda os níveis por WebSocket em 127.0.0.1:7425 (`hello` com o dispositivo e o número de canais, `levels` com pico e RMS lineares, `waiting` sem a pedaleira). Medido na pedaleira em 2026-12-02 com palhetadas: a guitarra limpa vem nos canais **5/6** (o mesmo sinal nos dois, de -62 dBFS parada a -12 no ataque), não no 7; 1/2 é a saída, 3/4 silêncio digital e 7/8 ficaram parados em -89 dBFS.
- **librarian `0x0b` getIR** `{0x70 slot}` devolve as amostras do slot como string de float32 LE (8192 bytes num IR de 2048). Só leitura.
- **Capturas NAM** são User IRs com cabeçalho `0.5, -0.5, 3.0, 2^e, 1871/1024, 10^(-input_level_dbu/20), 10^((-18 - loudness)/20), 0` (`nam_lite.ir_samples`). No slot 3 da unidade de teste: 15,0 dBu e loudness -10,1 dB.
- **NAM A2 Lite** fica no modelo 555 com os dez valores do Xenomorph Fuzz Mono, na ordem do preset: Input (Gain, 0 dB em 0,5, passos de 0,4 dB), Treble, Output (Level, ganho 4k²), Polarity (Clipping), Bass, Mid, Model (MinFreq, o slot de IR 1..128), Mid Freq (MaxFreq, 150 a 3000 Hz), Q (WaveShape: 0,7, 1,4, 2,8) e High Cut (Sensitivity, 1,0 = desligado). Conferido num preset da unidade (captura 3, knobs no centro, Q 0,7, High Cut desligado).
- **Knobs extras:** num preset da unidade o Deluxe Comp guarda 10 valores, os 7 dele mais Mtr Position, Mtr Direction e Mtr Size. O FX Loop com HXtra guarda 7: Send, Return, Mix, NoiseGate, GateThreshold, GateDecay e o trails no fim (montado pelo 0x28 no preset 16 em 2026-12-03). Os do Return, Noise Gate e o Metronome (modelo 181) vêm das fontes do HXtra e ainda não foram vistos num preset.

## Tipo do split e importação (2026-12-02)

- **Tipo do split:** os modelos são 256 A/B (`RouteTo`, `bypass`), 257 Y (`BalanceA`, `BalanceB`, `bypass`), 258 Crossover (`Frequency`, `Reverse`, `bypass`) e 563 Dynamic (`Threshold`, `Attack`, `Decay`, `Reverse`, `bypass`). O app troca a chave 8 do split e põe os knobs do novo modelo no padrão em `{2 quantidade, 3 quantidade, 4 valores}`, pelo edit buffer. **Testado** (2026-12-02, preset 16, um bloco no B1): Crossover, A/B, Dynamic e Y aceitos, e o edit buffer lido de volta (gerado do estado ao vivo) traz o modelo novo, os knobs padrão e o split no mesmo lugar.
- **Importação de cab sozinho, looper e FX Loop:** resolvida depois; ver "Setlist .hls e cab sozinho" e "Looper, FX Loop, cab duplo e cab antigo".

## Setlist .hls e cab sozinho (2026-12-02)

- **`.hls`** (HX Edit 3.71, HX Stomp): `{version 2, meta {build_sha, device, device_version, modifieddate, application, name, appversion}, encoding "Base64", encoded_data, compression {crc32, decompressed_size, type "zlib"}, schema "L6Setlist"}`. `encoded_data` é base64 de zlib de um JSON `{meta {name}, presets [126]}`; cada preset é o `data` de um `.hlx` (`meta {name, build_sha}`, `device`, `tone`, `device_version`). Slots vazios vêm como "New Preset". O CRC-32 é do JSON descomprimido.
- **Cab sozinho** (motor novo, `HD2_CabMicIr_*` sem Pan/Delay): classe 31 (chave 9), os 7 knobs (Mic inteiro, Position, Distance, Angle, LowCut, HighCut, Level em float32) em `{2 7, 3 7, 4 valores}` e a chave 12 vazia. Conferido lendo os slots 97, 105 e 107 da pedaleira contra o mesmo preset no `.hls`: os 20 slots iguais.
- **FX Loop** apareceu num preset da pedaleira com a classe 9 (modelo 141). Importado desde 2026-12-03 (seção seguinte).

## Looper, FX Loop, cab duplo e cab antigo (testado numa HX Stomp com HXtra, 2026-12-03)

Referências: o setlist `.hls` do usuário (looper no preset 82, FX Loop nos 109, 110, 116 e 118) e o setlist de fábrica da HX Stomp que vem com o Helix Native (cab duplo, cab antigo sozinho e amp com cab antigo; só consultado na máquina, nada dele vai para o repo). O formato na pedaleira saiu de blocos montados pelo `0x28` no edit buffer do preset 16 e lidos com `0x16`.

- **FX Loop** (`HD2_FXLoop*`, modelos 141 a 146): no arquivo é `@type 7` com `@trails`, como um delay, mas na pedaleira é classe 9. Valores `{2 n, 3 n - 1, 4 [Send, Return, Mix, (gate do HXtra), trails]}`. Os presets 109, 110, 116 e 118 lidos da pedaleira (de antes do HXtra, só 4 valores) batem slot a slot com o que o app monta do `.hls` (o 116 só difere num Return editado depois).
- **Looper** (`HD2_LooperOneSwitch`, `@type 6`, modelos 504 mono e 505 estéreo): o slot é do tipo 7 (chave 19), não 6, e o corpo é `{8 modelo, 9 22, 10 ligado, 7 {2 4, 3 4, 4 [Playback, Overdub, lowCut, highCut]}}`, sem chave 24. O `Helix.sym` lista mais seis parâmetros que a pedaleira não guarda. O editor lê o looper desse slot (modelo da chave 8, knobs da chave 7) e liga e desliga como qualquer bloco; editar os knobs ou trocar o modelo pela pedaleira (`0x1e`, `0x28`, `0x2b`) ainda não foi testado, então o editor só mostra esses valores.
- **Cab antigo sozinho** (`HD2_Cab*` sem MicIr, `@type 2`): classe 15, valores `{2 6, 3 5, 4 [Distance, LowCut, HighCut, EarlyReflections, Level, mic]}`: o `@mic` do arquivo (inteiro, padrão 5) vai no fim, com a contagem da chave 3 uma a menos, como o trails.
- **Amp com cab antigo** (`@type 3`): classe 18, chave 24 `{23 true, 25 amp, 26 cab}`, o cab na chave 12 no mesmo formato do cab sozinho, com o `@mic` do nó `cabN`.
- **Cab duplo** (`@type 4`): o nó do bloco é o cab A (um `HD2_CabMicIr_*WithPan`) e aponta com `@cab` para o nó do cab B. Na pedaleira: classe 32, chave 24 `{23 true, 25 cab A, 26 cab B}`, chaves 11 e 12 com os 9 valores de cada metade (Mic inteiro, Position, Distance, Angle, LowCut, HighCut, Level, Pan, Delay; sem IrData).
- **Recusados:** cab duplo de dois cabs antigos (existe em presets de fábrica da HX Stomp, mas o `0x28` com 25 e 26 = 66 foi recusado com -306, então o formato não foi visto) e amp com metade de cab duplo. O `@type 8` (3 Note Generator) também segue recusado.
- **Escrita e releitura:** um preset de cada tipo (fábrica 22, 53 e 55, usuário 82 e 109), montado pelo app, foi gravado no edit buffer do preset 16 com `0x15` e lido de volta com `0x16`: todos os blocos voltaram iguais, o footswitch do looper também. Só o split e o join de presets sem caminho B voltam com a posição (chave 13) em 0, como já acontecia. Nada foi salvo; o preset 16 continuou "New Preset".
- **Setlists:** o do usuário passa a importar os 126 presets; o de fábrica da HX Stomp importa 123 de 126 (ficam de fora dois cabs duplos de cabs antigos e um 3 Note Generator).

## Entrada, saída, snapshots e desfazer (testado numa HX Stomp, 2026-12-02)

- Slot 0 (entrada): `{5 origem, 7 {4 [Input Gate, Threshold, Decay]}}`; slot 9 (saída): `{6 destino, 7 {4 [Pan, Level]}}`. Gravar pelo 0x15 com gate ligado, threshold -60 e level -3,5 voltou igual. As pontas do caminho B (dentro do split e do join) não guardam valores.
- Seção 10, chave 13: uma flag por slot, false quando o bypass do bloco não segue os snapshots. Gravada pelo 0x15 e lida de volta.
- Regravar pelo 0x15 o documento de antes de remover um bloco traz o bloco de volta (mesmo modelo e knobs): é o que o desfazer do app faz.
