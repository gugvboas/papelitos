// Se o código do app não chegar (rede ruim ou site sendo atualizado), tenta de novo em vez de deixar a tela em branco.
// Arquivo separado e sem módulos: a política de segurança bloqueia scripts dentro do HTML.
(function () {
  var KEY = 'recargas'
  var MAX = 3
  var failed = false
  var root = function () { return document.getElementById('root') }
  var started = function () { return root() && !root().querySelector('[data-boot]') }
  var count = function (n) {
    try {
      if (n === undefined) return Number(sessionStorage.getItem(KEY)) || 0
      if (n) sessionStorage.setItem(KEY, String(n))
      else sessionStorage.removeItem(KEY)
    } catch (e) { return MAX }
    return n
  }
  var recover = function () {
    if (failed || started()) return
    failed = true
    var tries = count()
    // Sem conseguir contar as tentativas, não recarrega sozinho: evita um ciclo sem fim.
    if (tries < MAX && count(tries + 1) === tries + 1) {
      setTimeout(function () { location.reload() }, 1000 * (tries + 1))
      return
    }
    count(0)
    var text = document.querySelector('[data-boot] p')
    var button = document.querySelector('[data-boot] button')
    text.textContent = 'Não consegui abrir o jogo. Confira a internet e tente de novo.'
    button.hidden = false
    button.onclick = function () { location.reload() }
  }
  addEventListener('error', function (e) {
    if (e.target && e.target.tagName === 'SCRIPT') recover()
  }, true)
  addEventListener('load', function () {
    setTimeout(function () { if (started()) count(0) }, 1000)
  })
  // Pedido pendurado: nem chega nem falha.
  setTimeout(recover, 15000)
})()
