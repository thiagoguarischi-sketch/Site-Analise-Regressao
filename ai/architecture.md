# Arquitetura

```
index.html + src/ (módulos ES)  ──/api──►  server/ (Express)  ──►  Supabase
                                               └──►  worker threads (cálculos)
```

## Site
- `landing.html`: página inicial. `index.html`: plataforma (telas, estilos e textos em dois idiomas).
- `src/app.js`: entrada. Expõe no `window` as funções usadas em `onclick`.
- `src/ui/`: telas. `src/regressions/`: telas dos modelos. `src/charts/`: gráficos. `src/services/`: API, conta e guardados. `src/core/`: apoio e tradução.
- `vendor/`: bibliotecas servidas pelo próprio site.
- `modulos.js`: mantém no `index.html` a lista de módulos. **Rode `node modulos.js` depois de criar ou apagar um arquivo em `src/`.**

Arquivos que valem para o site inteiro:

| Arquivo | Papel |
|---|---|
| `src/ui/endereco.js` | Endereço por aba (`#credito`) e botão Voltar |
| `src/ui/acessivel.js` | Rótulos de campos e descrição dos gráficos para leitores de tela |
| `src/ui/celular.js` | Telas do celular |
| `src/ui/rascunho.js` | O que está digitado volta depois do F5 |
| `src/services/supabaseService.js` | Sessão, modo demo, chamadas à API e falta de conexão |
| `sw.js` | Leitura sem internet |

## Servidor
- `server/index.js`: segurança (helmet, CORS, limites) e rotas. No uso local, também entrega o site.
- `server/routes/`: confere login, tamanho e cota. Não faz contas.
- `server/compute/fila.js`: distribui os cálculos entre processos. Contas pesadas nunca ocupam todos.
- `server/compute/operario.js`: o processo que calcula. Um método novo entra na lista `CONTAS`.
- `server/compute/analise.js`: modelos de `POST /api/analyze`. Os demais arquivos são os métodos.
- `server/services/`: acesso ao banco.

## Conta e demo
- Local: calcula sem conta. Publicado: Construtor, Antitruste e Crédito pedem login ao calcular; os modelos simples aceitam até 500 linhas.
- No demo, a sessão da conta fica invisível para a aba, e rascunhos usam chaves com o final `_demo`.
