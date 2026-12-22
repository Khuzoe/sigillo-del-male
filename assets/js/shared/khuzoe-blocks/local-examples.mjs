// Bozze dimostrative delle estensioni locali, separate dai programmi dell’SDK.
export const localExamples = [{
  "title": "Pugno · Benedizione al secondo colpo",
  "entry": "esempio.pugno",
  "manifest": {
    "version": 1,
    "rules": [{
      "id": "esempio.pugno",
      "on": "activity.use",
      "steps": [
        {
          "op": "range.check",
          "args": {"feet": 10},
          "as": "aPortata"
        },
        {
          "op": "guard",
          "args": {"test": {"$ref": "aPortata"}, "otherwise": false}
        },
        {
          "op": "attack.roll",
          "args": {"mode": "melee", "spell": false},
          "as": "attacco"
        },
        {
          "op": "guard",
          "args": {
            "test": {"$calc": "includes", "args": [[true, false], {"$ref": "attacco.hit"}]},
            "otherwise": false
          }
        },
        {
          "op": "counter.streak",
          "args": {"family": "pugno", "threshold": 2, "hit": {"$ref": "attacco.hit"}},
          "as": "secondoColpo"
        },
        {
          "op": "guard",
          "args": {"test": {"$ref": "attacco.hit"}, "otherwise": false}
        },
        {
          "op": "dice.roll",
          "args": {
            "count": {"$calc": "if", "args": [{"$ref": "attacco.critical"}, 4, 2]},
            "sides": 8
          },
          "as": "danni"
        },
        {
          "op": "damage.apply",
          "args": {"amount": {"$ref": "danni"}, "type": "bludgeoning"},
          "when": {"$calc": "ne", "args": [{"$ref": "danni"}, null]}
        },
        {
          "op": "save.roll",
          "args": {"ability": "str", "dc": 21},
          "when": {"$ref": "attacco.critical"},
          "as": "salvezza"
        },
        {
          "op": "condition.apply",
          "args": {"status": "prone"},
          "when": {
            "$calc": "eq",
            "args": [{"$calc": "coalesce", "args": [{"$ref": "salvezza.success"}, {"$ref": "salvezza"}]}, false]
          }
        },
        {
          "op": "effect.apply",
          "args": {
            "seconds": 60,
            "changes": [["attacks", "1d4"], ["allSaves", "1d4"]],
            "concentration": true,
            "recipients": {"selection": "self", "distinct": true}
          },
          "when": {"$ref": "secondoColpo"}
        },
        {
          "op": "return",
          "args": {"value": {"danni": {"$ref": "danni"}, "benedizione": {"$ref": "secondoColpo"}}}
        }
      ]
    }]
  },
  "trial": {
    "input": {
      "sequence": {
        "previous": [{"hit": true}]
      }
    },
    "replies": {
      "range.check": [true],
      "attack.roll": [{"hit": true, "critical": true}],
      "dice.roll": [18],
      "save.roll": [false]
    },
    "iterations": {}
  }
}];
