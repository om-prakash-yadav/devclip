// Extracts from tonybaloney/vscode-pets c9ed4f736bda011f361e052e252b947928501d68.
// Copyright (c) 2022 Anthony Shaw, MIT. See public/licenses/vscode-pets.txt.
// states.ts enum represented as a constant for Node's type stripping.
// Dog.sequence and BasePetType.chooseNextState are the upstream implementations.
export const States = {
    sitIdle: 'sit-idle',
    walkRight: 'walk-right',
    walkLeft: 'walk-left',
    runRight: 'run-right',
    runLeft: 'run-left',
    lie: 'lie',
    wallHangLeft: 'wall-hang-left',
    wallDigLeft: 'wall-dig-left',
    wallNap: 'wall-nap',
    climbWallLeft: 'climb-wall-left',
    jumpDownLeft: 'jump-down-left',
    land: 'land',
    swipe: 'swipe',
    idleWithBall: 'idle-with-ball',
    chase: 'chase',
    chaseFriend: 'chase-friend',
    standRight: 'stand-right',
    standLeft: 'stand-left',
} as const;
type States = typeof States[keyof typeof States];

export class InvalidStateError extends Error {
    fromState: States;
    petType: string;

    constructor(fromState: States, petType: string) {
        super(`Invalid state ${fromState} for pet type ${petType}`);
        this.fromState = fromState;
        this.petType = petType;
    }
}

export class Dog {
    label = 'dog';
    sequence = {
        startingState: States.sitIdle,
        sequenceStates: [
            {
                state: States.sitIdle,
                possibleNextStates: [
                    States.walkRight,
                    States.runRight,
                    States.lie,
                ],
            },
            {
                state: States.lie,
                possibleNextStates: [States.walkRight, States.runRight],
            },
            {
                state: States.walkRight,
                possibleNextStates: [States.walkLeft, States.runLeft],
            },
            {
                state: States.runRight,
                possibleNextStates: [States.walkLeft, States.runLeft],
            },
            {
                state: States.walkLeft,
                possibleNextStates: [
                    States.sitIdle,
                    States.lie,
                    States.walkRight,
                    States.runRight,
                ],
            },
            {
                state: States.runLeft,
                possibleNextStates: [
                    States.sitIdle,
                    States.lie,
                    States.walkRight,
                    States.runRight,
                ],
            },
            {
                state: States.chase,
                possibleNextStates: [States.idleWithBall],
            },
            {
                state: States.idleWithBall,
                possibleNextStates: [
                    States.walkRight,
                    States.walkLeft,
                    States.runLeft,
                    States.runRight,
                ],
            },
        ],
    };

    chooseNextState(fromState: States): States {
        // Work out next state
        var possibleNextStates: States[] | undefined = undefined;
        for (var i = 0; i < this.sequence.sequenceStates.length; i++) {
            if (this.sequence.sequenceStates[i].state === fromState) {
                possibleNextStates =
                    this.sequence.sequenceStates[i].possibleNextStates;
                break;
            }
        }
        if (!possibleNextStates) {
            throw new InvalidStateError(fromState, this.label);
        }
        // randomly choose the next state
        const idx = Math.floor(Math.random() * possibleNextStates.length);
        return possibleNextStates[idx];
    }
}
