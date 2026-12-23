# Gera, no R, os resultados de referência da regressão linear em dados reais. Uso: Rscript linear_r.R > linear_r.json
op <- options(digits = 17)
num <- function(v) paste0("[", paste(sprintf("%.17g", as.numeric(v)), collapse = ","), "]")
caso <- function(nome, d, y, xs) {
  d <- na.omit(d[, c(y, xs)]); m <- lm(reformulate(xs, y), d); s <- summary(m); e <- resid(m); X <- as.matrix(d[, xs, drop = FALSE])
  bp <- nrow(d) * summary(lm(e^2 ~ X))$r.squared; sw <- shapiro.test(e); f <- s$fstatistic
  novo <- as.data.frame(lapply(d[, xs, drop = FALSE], function(v) mean(v) + 1.3 * sd(v)))
  pr <- function(i, l) predict(m, novo, interval = i, level = l)
  vif <- if (length(xs) > 1) diag(solve(cor(X))) else 1
  it <- list(y = d[[y]], beta = coef(m), se = s$coefficients[, 2], t = s$coefficients[, 3], p = s$coefficients[, 4], ci = t(confint(m)),
    r2 = c(s$r.squared, s$adj.r.squared), sigma = s$sigma, F = c(f[1], pf(f[1], f[2], f[3], lower.tail = FALSE)), hat = hatvalues(m), rstd = rstandard(m), cook = cooks.distance(m),
    resid = e, sw = c(sw$statistic, sw$p.value), bp = c(bp, pchisq(bp, length(xs), lower.tail = FALSE)), dw = sum(diff(e)^2) / sum(e^2), vif = vif,
    curva = if (length(xs) == 1 && nrow(d) > 4) summary(lm(d[[y]] ~ poly(d[[xs]], 2)))$coefficients[3, 3:4] else 0,
    novo = unlist(novo), conf95 = pr("confidence", .95), prev95 = pr("prediction", .95), conf90 = pr("confidence", .90), prev99 = pr("prediction", .99))
  X <- paste0("[", paste(apply(X, 2, num), collapse = ","), "]")
  paste0('"', nome, '":{"X":', X, ",", paste(sprintf('"%s":%s', names(it), sapply(it, num)), collapse = ","), "}")
}
set.seed(1); g <- data.frame(x = rnorm(3000, 50, 10)); g$z <- runif(3000); g$y <- 3 + .02 * g$x + rnorm(3000)
esc <- data.frame(x = cars$speed * 1e9, y = cars$dist * 1e-6)
cat("{", paste(c(
  caso("cars", cars, "dist", "speed"), caso("faithful", faithful, "eruptions", "waiting"), caso("women", women, "weight", "height"),
  caso("anscombe 1", anscombe, "y1", "x1"), caso("anscombe 3 (outlier)", anscombe, "y3", "x3"), caso("mtcars simples", mtcars, "mpg", "wt"),
  caso("escala extrema", esc, "y", "x"), caso("n = 4", cars[c(1, 9, 20, 50), ], "dist", "speed"), caso("simulado n = 3000", g, "y", "x"),
  caso("mtcars 3 X", mtcars, "mpg", c("wt", "hp", "qsec")), caso("mtcars 10 X", mtcars, "mpg", names(mtcars)[-1]), caso("swiss 5 X", swiss, "Fertility", names(swiss)[-1]),
  caso("stackloss 3 X", stackloss, "stack.loss", names(stackloss)[1:3]), caso("trees 2 X", trees, "Volume", c("Girth", "Height")),
  caso("airquality 3 X", airquality, "Ozone", c("Solar.R", "Wind", "Temp")), caso("simulado 2 X n = 3000", g, "y", c("x", "z"))), collapse = ",\n"), "}")
