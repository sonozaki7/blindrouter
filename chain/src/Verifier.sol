// SPDX-License-Identifier: GPL-3.0
/*
    Copyright 2021 0KIMS association.

    This file is generated with [snarkJS](https://github.com/iden3/snarkjs).

    snarkJS is a free software: you can redistribute it and/or modify it
    under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    snarkJS is distributed in the hope that it will be useful, but WITHOUT
    ANY WARRANTY; without even the implied warranty of MERCHANTABILITY
    or FITNESS FOR A PARTICULAR PURPOSE. See the GNU General Public
    License for more details.

    You should have received a copy of the GNU General Public License
    along with snarkJS. If not, see <https://www.gnu.org/licenses/>.
*/

pragma solidity >=0.7.0 <0.9.0;

contract Groth16Verifier {
    // Scalar field size
    uint256 constant r    = 21888242871839275222246405745257275088548364400416034343698204186575808495617;
    // Base field size
    uint256 constant q   = 21888242871839275222246405745257275088696311157297823662689037894645226208583;

    // Verification Key data
    uint256 constant alphax  = 17214292156302704408404733368074171968263399856095870865264415880448092279748;
    uint256 constant alphay  = 6933906684232492584455546441361679597024309069497650828897651176984316777808;
    uint256 constant betax1  = 6576728939563563645724320755733822171615752226479524155593954526884363161061;
    uint256 constant betax2  = 7975240006241126516690630662616860879769562550309989649042379152919690330117;
    uint256 constant betay1  = 18223863117844132288049100592910622704134030196668747008087189470214100851815;
    uint256 constant betay2  = 19693980810300663992484595504277009798885074495281202160918017515743764016492;
    uint256 constant gammax1 = 11559732032986387107991004021392285783925812861821192530917403151452391805634;
    uint256 constant gammax2 = 10857046999023057135944570762232829481370756359578518086990519993285655852781;
    uint256 constant gammay1 = 4082367875863433681332203403145435568316851327593401208105741076214120093531;
    uint256 constant gammay2 = 8495653923123431417604973247489272438418190587263600148770280649306958101930;
    uint256 constant deltax1 = 5775209448026883460017966386909790874212911271386078621487612438361172273279;
    uint256 constant deltax2 = 2033073584370923116484423480568022456596295123965509762943615400933544496562;
    uint256 constant deltay1 = 12256507916366287986025232050903876324715479181766553447680157859298356473369;
    uint256 constant deltay2 = 9504649525547717129918463258648263914654063620838970108025035784631766655;

    
    uint256 constant IC0x = 8675642659509668477185319331218396430744074527046176110897442631580654961705;
    uint256 constant IC0y = 10563727992430108399849990670394117058069436661241240195321916609324352020185;
    
    uint256 constant IC1x = 15585315443945687148314683748010853770365568299848359123363428741505394318435;
    uint256 constant IC1y = 21813453181970011054382658579001455830111223553261158645303039454922223274292;
    
    uint256 constant IC2x = 12214598653288374268910521450767403702375947196526463475737496257605802233443;
    uint256 constant IC2y = 10417019505737670107305866006055364359011246505583622086015790049315109810669;
    
    uint256 constant IC3x = 7421441972429053222881712365880479461331018843764456109650014874473999464726;
    uint256 constant IC3y = 21466986290930242850756786159390064142703848760767531705961387579179830262101;
    
    uint256 constant IC4x = 15221547332106210539056716578600916458177113784989821542791023453045153771495;
    uint256 constant IC4y = 4674736065248764000227228316307319516234067398387144602528507462515315397670;
    
    uint256 constant IC5x = 16878538751064989706753715893895147218874179493193550779252855397248799966485;
    uint256 constant IC5y = 19045047447387363858390421190774197547575407388353270076155324292958258950662;
    
 
    // Memory data
    uint16 constant pVk = 0;
    uint16 constant pPairing = 128;

    uint16 constant pLastMem = 896;

    function verifyProof(uint[2] calldata _pA, uint[2][2] calldata _pB, uint[2] calldata _pC, uint[5] calldata _pubSignals) external view returns (bool) {
        assembly {
            function checkField(v) {
                if iszero(lt(v, r)) {
                    mstore(0, 0)
                    return(0, 0x20)
                }
            }
            
            // G1 function to multiply a G1 value(x,y) to value in an address
            function g1_mulAccC(pR, x, y, s) {
                let success
                let mIn := mload(0x40)
                mstore(mIn, x)
                mstore(add(mIn, 32), y)
                mstore(add(mIn, 64), s)

                success := staticcall(sub(gas(), 2000), 7, mIn, 96, mIn, 64)

                if iszero(success) {
                    mstore(0, 0)
                    return(0, 0x20)
                }

                mstore(add(mIn, 64), mload(pR))
                mstore(add(mIn, 96), mload(add(pR, 32)))

                success := staticcall(sub(gas(), 2000), 6, mIn, 128, pR, 64)

                if iszero(success) {
                    mstore(0, 0)
                    return(0, 0x20)
                }
            }

            function checkPairing(pA, pB, pC, pubSignals, pMem) -> isOk {
                let _pPairing := add(pMem, pPairing)
                let _pVk := add(pMem, pVk)

                mstore(_pVk, IC0x)
                mstore(add(_pVk, 32), IC0y)

                // Compute the linear combination vk_x
                
                g1_mulAccC(_pVk, IC1x, IC1y, calldataload(add(pubSignals, 0)))
                
                g1_mulAccC(_pVk, IC2x, IC2y, calldataload(add(pubSignals, 32)))
                
                g1_mulAccC(_pVk, IC3x, IC3y, calldataload(add(pubSignals, 64)))
                
                g1_mulAccC(_pVk, IC4x, IC4y, calldataload(add(pubSignals, 96)))
                
                g1_mulAccC(_pVk, IC5x, IC5y, calldataload(add(pubSignals, 128)))
                

                // -A
                mstore(_pPairing, calldataload(pA))
                mstore(add(_pPairing, 32), mod(sub(q, calldataload(add(pA, 32))), q))

                // B
                //
                // NOTE ON G2 ORDERING.  `_pB` is expected to ALREADY be in
                // EIP-197 order, i.e. [x_im, x_re, y_im, y_re], and is passed
                // through unchanged here.  The verification-key constants
                // above (betax1/betax2/...) are likewise emitted im-first.
                //
                // The swap therefore happens on the CALLER side, not in this
                // contract.  `snarkjs zkey export soliditycalldata` performs
                // it for you (see src/groth16_exportsoliditycalldata.js).  If
                // you build calldata by hand from a proof.json, you must swap
                // each G2 coordinate pair yourself:
                //
                //     B = [[pi_b[0][1], pi_b[0][0]],
                //          [pi_b[1][1], pi_b[1][0]]]
                //
                // Passing proof.json's natural order straight through yields
                // an off-curve point; the pairing precompile then fails and
                // verifyProof returns false for an otherwise valid proof.
                mstore(add(_pPairing, 64), calldataload(pB))
                mstore(add(_pPairing, 96), calldataload(add(pB, 32)))
                mstore(add(_pPairing, 128), calldataload(add(pB, 64)))
                mstore(add(_pPairing, 160), calldataload(add(pB, 96)))

                // alpha1
                mstore(add(_pPairing, 192), alphax)
                mstore(add(_pPairing, 224), alphay)

                // beta2
                mstore(add(_pPairing, 256), betax1)
                mstore(add(_pPairing, 288), betax2)
                mstore(add(_pPairing, 320), betay1)
                mstore(add(_pPairing, 352), betay2)

                // vk_x
                mstore(add(_pPairing, 384), mload(add(pMem, pVk)))
                mstore(add(_pPairing, 416), mload(add(pMem, add(pVk, 32))))


                // gamma2
                mstore(add(_pPairing, 448), gammax1)
                mstore(add(_pPairing, 480), gammax2)
                mstore(add(_pPairing, 512), gammay1)
                mstore(add(_pPairing, 544), gammay2)

                // C
                mstore(add(_pPairing, 576), calldataload(pC))
                mstore(add(_pPairing, 608), calldataload(add(pC, 32)))

                // delta2
                mstore(add(_pPairing, 640), deltax1)
                mstore(add(_pPairing, 672), deltax2)
                mstore(add(_pPairing, 704), deltay1)
                mstore(add(_pPairing, 736), deltay2)


                let success := staticcall(sub(gas(), 2000), 8, _pPairing, 768, _pPairing, 0x20)

                isOk := and(success, mload(_pPairing))
            }

            let pMem := mload(0x40)
            mstore(0x40, add(pMem, pLastMem))

            // Validate that all evaluations ∈ F
            
            checkField(calldataload(add(_pubSignals, 0)))
            
            checkField(calldataload(add(_pubSignals, 32)))
            
            checkField(calldataload(add(_pubSignals, 64)))
            
            checkField(calldataload(add(_pubSignals, 96)))
            
            checkField(calldataload(add(_pubSignals, 128)))
            

            // Validate all evaluations
            let isValid := checkPairing(_pA, _pB, _pC, _pubSignals, pMem)

            mstore(0, isValid)
             return(0, 0x20)
         }
     }
 }
