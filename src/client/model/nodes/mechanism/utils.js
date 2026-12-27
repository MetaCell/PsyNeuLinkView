import { FunctionsParams, OptionsTypes } from "../utils";

export const extractParams = (base, params, isThisFromSummary) => {
    if (base?.hasOwnProperty('functions') && base?.hasOwnProperty('metadata')) {
        for (const key in params) {
            if (key === 'function') {
                params[key] = extractFunction(base?.functions[Object.keys(base?.functions)[0]], isThisFromSummary)
            } else {
                params[key] = extractByType(key, base, isThisFromSummary);
            }
        }
    }
    return params;
};


const extractByType = (key, functionObj, isThisFromSummary) => {
    const nodeType = functionObj.metadata.type;
    const paramInfo = OptionsTypes[nodeType][key];
    if (paramInfo.hasOwnProperty('type') && functionObj.metadata.hasOwnProperty(key)) {
        switch (paramInfo.type) {
            case 'number':
            case 'string':
            case 'boolean':
                return extractPrimitive(functionObj.metadata[key], isThisFromSummary);
            case 'array':
                return extractArray(functionObj.metadata[key], isThisFromSummary);
            case 'function':
                // Function fields other than 'function' itself (e.g. integrator_function,
                // termination_measure) used to show the node's first function, whatever it was,
                // and the code generator then wrote that into every one of them (an LCAMechanism
                // got integrator_function=pnl.Logistic()). Leave them empty: PsyNeuLink then
                // uses its defaults, and values the script set come from the live objects.
                return '';
            default:
                return '';
        }
    }
    return '';
}


const extractFunction = (functionObj, isThisFromSummary) => {
    const functionType = functionObj.metadata?.type;
    const functionParams = FunctionsParams[functionType];
    let functionString = 'pnl.' + functionType + '(';
    for (const funcParam in functionParams) {
        if ((isThisFromSummary || functionParams[funcParam]?.required) && functionObj?.args?.hasOwnProperty(funcParam)) {
            functionString += funcParam + '=' + functionObj?.args[funcParam] + ',';
        }
    }
    functionString += ')';
    return functionString;
}


const extractPrimitive = (functionObj, isThisFromSummary) => {
    // The summary sometimes holds a whole object here, e.g. a recurrent layer's
    // combination_function. The panel and the code generator need a value they can show and
    // write as code, so leave it blank, as if the script hadn't set it.
    if (functionObj !== null && typeof functionObj === 'object') {
        return '';
    }
    return functionObj;
}

const extractArray = (functionObj, isThisFromSummary) => {
    let arrayString = '[';
    for (const arrayItem in functionObj) {
        arrayString += extractPrimitive(functionObj[arrayItem], isThisFromSummary) + ',';
    }
    arrayString += ']';
    return arrayString;
}