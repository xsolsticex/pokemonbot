const Pokedex = (() => {
    const pokemonKey = mon => mon.shiny ? `${mon.id}-shiny` : String(mon.id);
    const collection = player => player.collection ??= Object.fromEntries(player.ids.map(id => [id, 1]));

    function receive(player, mon) {
        const owned = collection(player);
        const key = pokemonKey(mon);
        owned[key] = (owned[key] ?? 0) + 1;
        const isNew = !player.ids.includes(mon.id);
        if (isNew) player.ids.push(mon.id);
        return isNew;
    }

    function capture(dex, key, name, mon) {
        const player = dex[key] ??= { name, ids: [], shiny: 0, total: 0 };
        player.name = name;
        player.total++;
        if (mon.shiny) player.shiny++;
        return receive(player, mon);
    }

    function trade(dex, sellerKey, buyerKey, offered, wanted) {
        const seller = dex[sellerKey];
        const buyer = dex[buyerKey];
        const offeredKey = pokemonKey(offered);
        const wantedKey = pokemonKey(wanted);
        if (!seller || !collection(seller)[offeredKey]) return 'missing-offered';
        if (!buyer || !collection(buyer)[wantedKey]) return 'missing-wanted';
        if (--seller.collection[offeredKey] === 0) delete seller.collection[offeredKey];
        if (--buyer.collection[wantedKey] === 0) delete buyer.collection[wantedKey];
        receive(seller, wanted);
        receive(buyer, offered);
        return 'ok';
    }

    return { pokemonKey, collection, capture, trade };
})();

if (typeof module !== 'undefined') module.exports = Pokedex;
