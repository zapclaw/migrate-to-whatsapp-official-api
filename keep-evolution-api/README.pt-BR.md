# Mantenha a Evolution API e troque só o canal

Os seus fluxos continuam na **Evolution API v2**, sozinha ou com n8n, Typebot ou Chatwoot. Só o
canal muda: o canal WhatsApp Business da Evolution, feito para a API Cloud da Meta, passa a
falar com o [ZapClaw][home] no lugar da Meta. O número passa a rodar na API Cloud oficial da Meta
com Coexistência, continua no app WhatsApp Business do celular, e você não precisa de um app
próprio na Meta.

[English](README.md) · [Español](README.es.md) · [Passo a passo no site][guide]

| Arquivo | O que é |
| --- | --- |
| [evolution.env](evolution.env) | As duas linhas de ambiente que apontam a Evolution para o ZapClaw |
| [create-instance.json](create-instance.json) | O corpo do `POST /instance/create` para a integração `WHATSAPP-BUSINESS` |
| [Caddyfile](Caddyfile) | Um site do Caddy que protege o endereço do webhook da Evolution |
| [nginx.conf](nginx.conf) | A mesma proteção para o nginx |

## O que você precisa

- Evolution API v2 (testada com a 2.3.8 num número real), acessível por HTTPS atrás de um proxy
  reverso.
- Uma [conta no ZapClaw][register] com o número conectado ([requisitos][coex]) e uma chave de
  API criada no painel.

## 1. Aponte a Evolution para o ZapClaw

Acrescente as linhas de [evolution.env](evolution.env) ao ambiente da Evolution e reinicie:

```sh
WA_BUSINESS_URL=https://api.zapclaw.app
WA_BUSINESS_VERSION=v25.0
```

A Evolution monta toda chamada à API Cloud com esses dois valores, então os envios, os uploads e
os downloads de mídia passam a ir para o ZapClaw, que os repassa à Meta para o número.

## 2. Crie a instância

Conectar o número ao ZapClaw desvincula os aparelhos da conta, então uma instância antiga da
Evolution no modo Baileys perde a sessão. Apague essa instância e crie a nova com o mesmo nome,
para os seus fluxos continuarem chamando os mesmos caminhos:

```sh
curl -X POST https://seu-host-evolution/instance/create \
  -H "apikey: $EVOLUTION_API_KEY" \
  -H "Content-Type: application/json" \
  -d @create-instance.json
```

Em [create-instance.json](create-instance.json), `number` é o **Phone Number ID** do número e
`businessId` o **WABA ID**, os dois no cartão do número no painel do ZapClaw, com botão de
copiar. `token` é a sua **chave de API do ZapClaw**.

## 3. Mande o webhook para a Evolution

No painel do ZapClaw, abra **Webhook**, escolha **Formato Meta** e digite o endereço do webhook
da Evolution, protegido como no passo 4:
`https://seu-host-evolution/<aleatório>/webhook/meta`.

O ZapClaw envia para lá o corpo do webhook da própria Meta, uma mudança por requisição: as
mensagens recebidas e as atualizações de status, assinadas com `X-Hub-Signature-256` e a chave
que o painel mostra. Mensagens que a sua equipe digita no app WhatsApp Business não são
enviadas, porque a Evolution não sabe lê-las. Cada entrega aparece nos logs do painel.

## 4. Proteja o endereço do webhook

A Evolution API não confere o cabeçalho `X-Hub-Signature-256`, então quem descobrir o endereço
do webhook dela consegue postar mensagens falsas. Publique o webhook só com um trecho aleatório
longo e feche o caminho sem ele:

```sh
openssl rand -hex 24
```

Coloque o resultado no lugar de `CHANGE_ME_LONG_RANDOM` no [Caddyfile](Caddyfile) ou no
[nginx.conf](nginx.conf), e dê ao ZapClaw o endereço com ele. Guarde esse trecho como uma
senha; se vazar, gere outro e atualize os dois lugares.

## 5. Teste

Escreva para o número de outro celular, confira se a mensagem chega à Evolution e ao seu fluxo,
e responda por ele.

## O que passa

| | Pelo ZapClaw |
| --- | --- |
| Envio de texto, respostas, reações, localizações, contatos, imagens, vídeo, documentos, áudio, botões, listas e templates aprovados | Sim |
| Recebimento de mensagens e de atualizações de status (enviada, entregue, lida), inclusive toques em botões e itens de lista | Sim, com o destino Formato Meta |
| Upload de mídia e download da mídia das mensagens recebidas | Sim, para todos os números da conta |
| Criar, editar ou apagar templates, mudar o perfil da empresa | Não: use o [painel ou a API][docs] |
| Mensagens digitadas no app WhatsApp Business | Não são enviadas à Evolution |
| Grupos | Não: a API Cloud da Meta não aceita grupos em números com Coexistência; eles continuam no app |

**Áudio que você envia.** O canal WhatsApp Business da Evolution envia áudio como arquivo de
áudio, nunca como mensagem de voz: ele chega com um ícone laranja de fone no lugar da sua foto de
perfil, como um áudio encaminhado.

**Arquivos que você recebe.** O canal WhatsApp Business da Evolution não os coloca no webhook dela,
nem com `base64` ligado. Um fluxo pega o arquivo com
`POST /chat/getBase64FromMediaMessage/{instance}`, passando a mensagem que recebeu em
`messages.upsert`, e a Evolution o baixa pelo ZapClaw. Com S3 ou MinIO ligado na Evolution, ela
guarda cada arquivo assim que ele chega.

**Envios recusados.** Um envio recusado pelo limite do plano ou pelo limite de um cliente volta no
formato de erro da Meta (código `131042` ou `80007`), com o código do próprio ZapClaw em
`error_data.details`. A Evolution responde à sua chamada de envio com status 201 e esse objeto de
erro no corpo, como faz com qualquer erro da Meta, então o fluxo confere o `code` no corpo.

Fora da janela de 24 horas desde a última mensagem do contato, e para escrever primeiro, a Meta
só aceita um template aprovado.

[home]: https://zapclaw.app/pt/?utm_source=github&utm_medium=referral&utm_campaign=evolution-channel
[register]: https://app.zapclaw.app/register?utm_source=github&utm_medium=referral&utm_campaign=evolution-channel
[coex]: https://zapclaw.app/pt/coexistence-requirements.html?utm_source=github&utm_medium=referral&utm_campaign=evolution-channel
[docs]: https://zapclaw.app/docs.html?utm_source=github&utm_medium=referral&utm_campaign=evolution-channel
[guide]: https://zapclaw.app/pt/migrate-evolution-api-to-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=evolution-channel#keep-evolution
