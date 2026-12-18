// Registry of analysis providers. Stage 1 registers the rules provider only; a model provider joins later through
// the same call. The registry answers which provider can serve a figure (capabilities), so the service never
// calls what a provider does not offer.

export class ProviderRegistry {
  #providers = new Map();

  /** @param {import('../contracts.mjs').AnalysisProvider} provider */
  register(provider) {
    if (this.#providers.has(provider.id)) throw new Error(`Provider already registered: ${provider.id}`);
    this.#providers.set(provider.id, provider);
    return this;
  }

  /** @param {string} id */
  get(id) {
    return this.#providers.get(id);
  }

  /** First provider, in registration order, that offers the metric; rules providers come first by registering them first. */
  forMetric(metricId) {
    for (const provider of this.#providers.values())
      if (provider.capabilities().metrics.includes(metricId)) return provider;
    return undefined;
  }

  ids() {
    return [...this.#providers.keys()];
  }
}
