# Regras

## Mudanças
- Pequenas e só no que foi pedido. Não remova nem altere funções fora do pedido.
- Sem framework e sem biblioteca nova.
- Texto na tela sempre em português e inglês: `L('texto', 'text')` ou `data-i18n`.
- Campo novo precisa de `<label for>` ou `aria-label`.
- `legacy/` não se altera.

## Segurança
- Dados passam sempre pelo servidor (`apiRequest`). O navegador usa o Supabase só para entrar na conta.
- Chaves secretas só em `server/.env`, que nunca vai para o GitHub. Mantenha `server/.env.example` atualizado.
- O servidor confere login, valida entradas, limita uso e não expõe erros internos.
- Texto de usuário entra na página com `esc()`.

## Cálculos
- Método novo ou alterado precisa de teste em `validacao/` e de uma linha em `src/ui/validacao.js`.
- Só afirme na tela o que foi testado.

## Antes de entregar
- Arquivo novo em `src/`: `node modulos.js`.
- `node --check` nos arquivos alterados e teste da tela no computador e no celular.
