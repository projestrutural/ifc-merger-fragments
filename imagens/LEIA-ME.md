# Imagens realistas do Tour virtual por e-mail

Recurso Premium. Enquanto a pessoa anda ou faz o passeio guiado, o tour guarda sozinho até 12 momentos. Ela confere, tira os que não quiser e pede as imagens. Um computador com o Blender calcula e envia o e-mail.

No IFC Merger, o botão **Imagens** guarda cada vista em que a pessoa para, com a caixa de corte. A página do tour, fora da tela, monta a cena com os acabamentos e o pedido segue o mesmo caminho.

```
Tour virtual ──cena + momentos──▶ Supabase (fila) ──▶ este programa ──▶ Blender (Cycles) ──▶ e-mail
```

A cena sai do servidor assim que as imagens são enviadas. O endereço é sempre o da conta de quem pediu.

## O computador

Qualquer Windows, Linux ou Mac com o [Blender](https://www.blender.org/download/) 5.2 ou mais novo. Uma placa NVIDIA, AMD ou Intel é usada sozinha; sem placa, funciona no processador, bem mais devagar. O programa busca os pedidos: não é preciso abrir portas nem ter endereço fixo.

## Preparar (uma vez)

1. No Supabase, em **Authentication → Users → Add user**, crie uma conta só para o computador, com **Auto Confirm User**.
2. No **SQL Editor**:
   ```sql
   select merger.autorizar_computador('imagens@suaempresa.com.br', 'PC do escritório');
   ```
   Essa conta só pega pedidos de imagens. A chave secreta do Supabase não é usada.
3. Copie `config.exemplo.json` para `config.json` e preencha a conta e o e-mail de envio (SMTP). **Não envie esse arquivo ao GitHub**; ele já está no `.gitignore`.
4. Confira: `iniciar.bat --teste` deve responder **Conta: ok** e **E-mail: ok**.
5. Abra `iniciar.bat` e deixe ligado. Para começar com o Windows, use o Agendador de Tarefas.
6. Em `public/nuvem.json`, acrescente `"imagens": true`. Antes disso, só a equipe vê o botão **Imagens**.

No Linux ou no Mac: `blender --background --factory-startup --python trabalhador.py -- config.json`.

## Na nuvem

O `Dockerfile` leva o mesmo programa para um serviço com placa NVIDIA (RunPod, Vast.ai, Google Cloud). Vários computadores podem atender a mesma fila. O Dockerfile ainda não foi testado.

## Liberar para uma conta

```sql
select merger.liberar_premium('pessoa@exemplo.com', false, false, true);  -- só as imagens
```

Cada conta pode fazer 10 pedidos em 30 dias, um por vez; a equipe não tem limite por mês. Mude em `merger.config`: `imagens_por_mes`, `imagens_mb` (tamanho da cena) e `imagens_fila_mb` (fila inteira).

## Ajustes do config.json

| Campo | Para quê |
|---|---|
| `amostras` | Qualidade. `0` escolhe sozinho: 160 com placa de vídeo, 48 sem. |
| `largura` | Largura em pixels; a altura é 9/16. |
| `clarear` | Clareia (positivo) ou escurece (negativo) todas as imagens. `0.5` já se nota. |
| `placa` | `auto` ou `cpu`. |
| `guardar` | `true` deixa uma cópia das imagens na pasta `trabalhos`. |
| `avisar` | E-mail que recebe um aviso quando um pedido falha 3 vezes. |

## Se algo der errado

Um pedido que falha volta para a fila e é tentado até 3 vezes. O registro do Blender fica em `trabalhos/<pedido>/registro.txt`. Para ver a fila: `select id, email, estado, tentativas, erro from merger.pedidos order by criado desc;`

`render.py` lê o formato de `src/lib/visit/fotos.ts`, do repositório `ifc-visita-3d`. Mude os dois juntos.
